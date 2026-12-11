//! Minimal RLP (Ethereum Yellow Paper, appendix B), enough for the 0x76 codec.
//!
//! Decoding is strict: non-canonical lengths, single bytes below 0x80 wrapped in a
//! header, and trailing bytes are all rejected.

use std::fmt;

/// An RLP item: a byte string or a list of items.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Item {
    Bytes(Vec<u8>),
    List(Vec<Item>),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RlpError {
    InputTooShort,
    TrailingBytes,
    NonCanonical,
    LengthOverflow,
    ExpectedBytes,
    ExpectedList,
    LeadingZero,
    IntegerOverflow,
}

impl fmt::Display for RlpError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InputTooShort => "input too short",
            Self::TrailingBytes => "trailing bytes after RLP item",
            Self::NonCanonical => "non-canonical RLP encoding",
            Self::LengthOverflow => "RLP length overflows usize",
            Self::ExpectedBytes => "expected a byte string, got a list",
            Self::ExpectedList => "expected a list, got a byte string",
            Self::LeadingZero => "integer has a leading zero byte",
            Self::IntegerOverflow => "integer too large for its type",
        })
    }
}

impl std::error::Error for RlpError {}

/// Strip leading zero bytes (the minimal big-endian form RLP uses for integers).
pub(crate) fn trim_leading_zeros(b: &[u8]) -> Vec<u8> {
    let start = b.iter().position(|&x| x != 0).unwrap_or(b.len());
    b[start..].to_vec()
}

impl Item {
    /// The empty byte string, `0x80` on the wire. New L1 uses it for "none".
    pub fn empty() -> Self {
        Item::Bytes(Vec::new())
    }

    pub fn bytes(b: impl Into<Vec<u8>>) -> Self {
        Item::Bytes(b.into())
    }

    /// Unsigned integer in minimal big-endian form (0 encodes as the empty string).
    pub fn uint(v: u128) -> Self {
        Item::Bytes(trim_leading_zeros(&v.to_be_bytes()))
    }

    pub fn as_bytes(&self) -> Result<&[u8], RlpError> {
        match self {
            Item::Bytes(b) => Ok(b),
            Item::List(_) => Err(RlpError::ExpectedBytes),
        }
    }

    pub fn as_list(&self) -> Result<&[Item], RlpError> {
        match self {
            Item::List(l) => Ok(l),
            Item::Bytes(_) => Err(RlpError::ExpectedList),
        }
    }

    /// True for the empty byte string.
    pub fn is_empty_bytes(&self) -> bool {
        matches!(self, Item::Bytes(b) if b.is_empty())
    }

    pub fn as_u128(&self) -> Result<u128, RlpError> {
        let b = self.as_bytes()?;
        if b.first() == Some(&0) {
            return Err(RlpError::LeadingZero);
        }
        if b.len() > 16 {
            return Err(RlpError::IntegerOverflow);
        }
        Ok(b.iter().fold(0u128, |acc, &x| (acc << 8) | u128::from(x)))
    }

    pub fn as_u64(&self) -> Result<u64, RlpError> {
        u64::try_from(self.as_u128()?).map_err(|_| RlpError::IntegerOverflow)
    }
}

/// Encode one item.
pub fn encode(item: &Item) -> Vec<u8> {
    let mut out = Vec::new();
    encode_into(item, &mut out);
    out
}

fn encode_into(item: &Item, out: &mut Vec<u8>) {
    match item {
        Item::Bytes(b) if b.len() == 1 && b[0] < 0x80 => out.push(b[0]),
        Item::Bytes(b) => {
            header(0x80, b.len(), out);
            out.extend_from_slice(b);
        }
        Item::List(items) => {
            let mut payload = Vec::new();
            for i in items {
                encode_into(i, &mut payload);
            }
            header(0xc0, payload.len(), out);
            out.extend_from_slice(&payload);
        }
    }
}

fn header(offset: u8, len: usize, out: &mut Vec<u8>) {
    if len <= 55 {
        out.push(offset + len as u8);
    } else {
        let l = trim_leading_zeros(&(len as u64).to_be_bytes());
        out.push(offset + 55 + l.len() as u8);
        out.extend_from_slice(&l);
    }
}

/// Decode exactly one item; bytes left over are an error.
pub fn decode(buf: &[u8]) -> Result<Item, RlpError> {
    let (item, rest) = decode_one(buf)?;
    if !rest.is_empty() {
        return Err(RlpError::TrailingBytes);
    }
    Ok(item)
}

fn read_len(short: u8, rest: &[u8]) -> Result<(usize, &[u8]), RlpError> {
    if short <= 55 {
        return Ok((usize::from(short), rest));
    }
    let n = usize::from(short - 55);
    if rest.len() < n {
        return Err(RlpError::InputTooShort);
    }
    let (len_bytes, rest) = rest.split_at(n);
    if len_bytes[0] == 0 {
        return Err(RlpError::NonCanonical);
    }
    if n > 8 {
        return Err(RlpError::LengthOverflow);
    }
    let len = len_bytes.iter().fold(0u64, |acc, &x| (acc << 8) | u64::from(x));
    let len = usize::try_from(len).map_err(|_| RlpError::LengthOverflow)?;
    if len <= 55 {
        return Err(RlpError::NonCanonical);
    }
    Ok((len, rest))
}

fn take(rest: &[u8], len: usize) -> Result<(&[u8], &[u8]), RlpError> {
    if rest.len() < len {
        return Err(RlpError::InputTooShort);
    }
    Ok(rest.split_at(len))
}

fn decode_one(buf: &[u8]) -> Result<(Item, &[u8]), RlpError> {
    let (&first, rest) = buf.split_first().ok_or(RlpError::InputTooShort)?;
    match first {
        0x00..=0x7f => Ok((Item::Bytes(vec![first]), rest)),
        0x80..=0xbf => {
            let (len, rest) = read_len(first - 0x80, rest)?;
            let (payload, rest) = take(rest, len)?;
            if len == 1 && payload[0] < 0x80 {
                return Err(RlpError::NonCanonical);
            }
            Ok((Item::Bytes(payload.to_vec()), rest))
        }
        0xc0..=0xff => {
            let (len, rest) = read_len(first - 0xc0, rest)?;
            let (mut payload, rest) = take(rest, len)?;
            let mut items = Vec::new();
            while !payload.is_empty() {
                let (item, r) = decode_one(payload)?;
                items.push(item);
                payload = r;
            }
            Ok((Item::List(items), rest))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(s: &str) -> Vec<u8> {
        alloy_primitives::hex::decode(s).unwrap()
    }

    #[test]
    fn yellow_paper_examples() {
        assert_eq!(encode(&Item::bytes(*b"dog")), h("83646f67"));
        assert_eq!(encode(&Item::List(vec![Item::bytes(*b"cat"), Item::bytes(*b"dog")])), h("c88363617483646f67"));
        assert_eq!(encode(&Item::empty()), h("80"));
        assert_eq!(encode(&Item::List(vec![])), h("c0"));
        assert_eq!(encode(&Item::uint(0)), h("80"));
        assert_eq!(encode(&Item::uint(15)), h("0f"));
        assert_eq!(encode(&Item::uint(1024)), h("820400"));
        assert_eq!(encode(&Item::bytes(vec![0u8])), h("00"));
        let long = Item::bytes(*b"Lorem ipsum dolor sit amet, consectetur adipisicing elit");
        let enc = encode(&long);
        assert_eq!(&enc[..2], &h("b838")[..]);
        assert_eq!(decode(&enc).unwrap(), long);
    }

    #[test]
    fn nested_round_trip() {
        let set = Item::List(vec![
            Item::List(vec![]),
            Item::List(vec![Item::List(vec![])]),
            Item::List(vec![Item::List(vec![]), Item::List(vec![Item::List(vec![])])]),
        ]);
        let enc = encode(&set);
        assert_eq!(enc, h("c7c0c1c0c3c0c1c0"));
        assert_eq!(decode(&enc).unwrap(), set);
    }

    #[test]
    fn rejects_non_canonical() {
        assert_eq!(decode(&h("8105")), Err(RlpError::NonCanonical)); // single byte < 0x80 wrapped
        assert_eq!(decode(&h("b80100")), Err(RlpError::NonCanonical)); // long form for short string
        assert_eq!(decode(&h("b9003800")), Err(RlpError::NonCanonical)); // leading zero in length
        assert_eq!(decode(&h("8364")), Err(RlpError::InputTooShort));
        assert_eq!(decode(&h("0000")), Err(RlpError::TrailingBytes));
        assert_eq!(decode(&h("")), Err(RlpError::InputTooShort));
        assert_eq!(Item::bytes(vec![0, 1]).as_u64(), Err(RlpError::LeadingZero));
        assert_eq!(Item::bytes(vec![1; 9]).as_u64(), Err(RlpError::IntegerOverflow));
    }
}
