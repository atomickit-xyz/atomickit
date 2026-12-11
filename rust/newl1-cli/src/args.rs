//! Option parsing with the same rules as Node's `util.parseArgs` in strict mode:
//! `--name value` or `--name=value`, booleans take no value, unknown options are errors.

use std::collections::HashMap;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Str,
    Multi,
    Bool,
}

#[derive(Default)]
pub struct Parsed {
    strings: HashMap<String, Vec<String>>,
    flags: HashMap<String, bool>,
    pub positionals: Vec<String>,
}

impl Parsed {
    pub fn get(&self, name: &str) -> Option<&str> {
        self.strings.get(name).and_then(|v| v.last()).map(String::as_str)
    }

    pub fn all(&self, name: &str) -> Vec<String> {
        self.strings.get(name).cloned().unwrap_or_default()
    }

    pub fn flag(&self, name: &str) -> bool {
        self.flags.get(name).copied().unwrap_or(false)
    }
}

pub fn parse(args: &[String], spec: &[(&str, Kind)], allow_positionals: bool) -> Result<Parsed, String> {
    let mut out = Parsed::default();
    let mut i = 0;
    while i < args.len() {
        let a = &args[i];
        i += 1;
        if a == "--" {
            out.positionals.extend(args[i..].iter().cloned());
            break;
        }
        let Some(body) = a.strip_prefix("--") else {
            if !allow_positionals {
                return Err(format!("Unexpected argument '{a}'. This command does not take positional arguments"));
            }
            out.positionals.push(a.clone());
            continue;
        };
        let (name, inline) = match body.split_once('=') {
            Some((n, v)) => (n, Some(v.to_string())),
            None => (body, None),
        };
        let Some(&(_, kind)) = spec.iter().find(|(n, _)| *n == name) else {
            return Err(format!("Unknown option '--{name}'"));
        };
        if kind == Kind::Bool {
            if inline.is_some() {
                return Err(format!("Option '--{name}' does not take an argument"));
            }
            out.flags.insert(name.to_string(), true);
            continue;
        }
        let value = match inline {
            Some(v) => v,
            None if i < args.len() && !args[i].starts_with("--") => {
                i += 1;
                args[i - 1].clone()
            }
            None => return Err(format!("Option '--{name} <value>' argument missing")),
        };
        let slot = out.strings.entry(name.to_string()).or_default();
        if kind == Kind::Str {
            slot.clear();
        }
        slot.push(value);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn parses_like_node() {
        let spec = [("call", Kind::Multi), ("rpc", Kind::Str), ("json", Kind::Bool)];
        let p = parse(&v(&["--call", "a", "--call=b", "--rpc", "x", "--json", "file"]), &spec, true).unwrap();
        assert_eq!(p.all("call"), ["a", "b"]);
        assert_eq!(p.get("rpc"), Some("x"));
        assert!(p.flag("json"));
        assert_eq!(p.positionals, ["file"]);
        assert!(parse(&v(&["--nope"]), &spec, true).is_err());
        assert!(parse(&v(&["--rpc"]), &spec, true).is_err());
        assert!(parse(&v(&["file"]), &spec, false).is_err());
        assert!(parse(&v(&["--json=1"]), &spec, false).is_err());
    }
}
