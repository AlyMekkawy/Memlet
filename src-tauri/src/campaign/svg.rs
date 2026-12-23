use std::ops::Range;

use crate::error::{AppError, ErrorCode};

const LINK: &str = "data-entity";

struct Attribute {
    name: Range<usize>,
    value: Range<usize>,
    end: usize,
}

struct Element {
    name: Range<usize>,
    attributes: Vec<Attribute>,
}

fn unsafe_file() -> AppError {
    AppError::new(
        ErrorCode::Validation,
        "This SVG is damaged or uses something Memlet can't read safely. Save it as a plain SVG in your drawing program, then add it again.",
    )
}

fn after(text: &str, from: usize, end: &str) -> Option<usize> {
    text.get(from..)?.find(end).map(|n| from + n + end.len())
}

fn skip_space(text: &str, at: usize) -> usize {
    text.len() - text[at..].trim_start_matches([' ', '\t', '\r', '\n']).len()
}

fn word(text: &str, at: usize) -> Option<Range<usize>> {
    let stops = [' ', '\t', '\r', '\n', '/', '>', '<', '=', '"', '\'', '&'];
    let len = text[at..].find(stops)?;
    (len > 0).then_some(at..at + len)
}

fn doctype(text: &str, mut at: usize) -> Option<usize> {
    loop {
        at += text[at..].find(['>', '[', '"', '\''])?;
        match text.as_bytes()[at] {
            b'>' => return Some(at + 1),
            b'[' => return None,
            quote => at = after(text, at + 1, &char::from(quote).to_string())?,
        }
    }
}

fn start_tag(text: &str, at: usize) -> Option<(Element, usize, bool)> {
    let name = word(text, at)?;
    let mut attributes: Vec<Attribute> = Vec::new();
    let mut at = name.end;
    loop {
        let next = skip_space(text, at);
        let rest = &text[next..];
        if rest.starts_with('>') {
            return Some((Element { name, attributes }, next + 1, false));
        }
        if rest.starts_with("/>") {
            return Some((Element { name, attributes }, next + 2, true));
        }
        if next == at {
            return None;
        }
        let attribute = word(text, next)?;
        let equals = skip_space(text, attribute.end);
        if !text[equals..].starts_with('=') {
            return None;
        }
        let open = skip_space(text, equals + 1);
        let quote = text[open..].chars().next().filter(|c| "\"'".contains(*c))?;
        let end = after(text, open + 1, &quote.to_string())?;
        let value = open + 1..end - 1;
        let repeated = attributes
            .iter()
            .any(|known| text[known.name.clone()] == text[attribute.clone()]);
        if repeated || text[value.clone()].contains('<') {
            return None;
        }
        attributes.push(Attribute {
            name: attribute,
            value,
            end,
        });
        at = end;
    }
}

fn scan(text: &str) -> Option<Vec<Element>> {
    let mut found = Vec::new();
    let mut open: Vec<Range<usize>> = Vec::new();
    let mut at = if text.starts_with('\u{feff}') { 3 } else { 0 };
    loop {
        let tag = text[at..].find('<').map(|n| at + n);
        if open.is_empty() && skip_space(text, at) != tag.unwrap_or(text.len()) {
            return None;
        }
        let Some(tag) = tag else {
            return (open.is_empty() && !found.is_empty()).then_some(found);
        };
        let rest = &text[tag..];
        at = if rest.starts_with("<!--") {
            after(text, tag + 4, "-->")?
        } else if rest.starts_with("<?") {
            after(text, tag + 2, "?>")?
        } else if rest.starts_with("<![CDATA[") && !open.is_empty() {
            after(text, tag + 9, "]]>")?
        } else if rest.starts_with("<!DOCTYPE") && found.is_empty() {
            doctype(text, tag + 9)?
        } else if rest.starts_with("</") {
            let name = word(text, tag + 2)?;
            if text[open.pop()?] != text[name.clone()] {
                return None;
            }
            let end = skip_space(text, name.end);
            text[end..].starts_with('>').then_some(end + 1)?
        } else {
            if open.is_empty() && !found.is_empty() {
                return None;
            }
            let (element, end, closed) = start_tag(text, tag + 1)?;
            if !closed {
                open.push(element.name.clone());
            }
            found.push(element);
            end
        };
    }
}

fn elements(text: &str) -> Result<Vec<Element>, AppError> {
    scan(text).ok_or_else(unsafe_file)
}

fn decode(value: &str) -> String {
    let mut out = String::new();
    let mut rest = value;
    while let Some(start) = rest.find('&') {
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        let end = rest.find(';').unwrap_or(0);
        let name = rest.get(1..end).unwrap_or_default();
        let code = name
            .strip_prefix('#')
            .and_then(|n| match n.strip_prefix('x') {
                Some(hex) => u32::from_str_radix(hex, 16).ok(),
                None => n.parse().ok(),
            });
        let decoded = match name {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ => code.and_then(char::from_u32),
        };
        out.push(decoded.unwrap_or('&'));
        rest = &rest[if decoded.is_some() { end + 1 } else { 1 }..];
    }
    out + rest
}

fn encode(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
        .replace('\t', "&#9;")
}

impl Element {
    fn link(&self, text: &str) -> Option<&Attribute> {
        self.attributes
            .iter()
            .find(|attribute| text[attribute.name.clone()] == *LINK)
    }
}

pub fn check(text: &str) -> Result<(), AppError> {
    let root = elements(text)?.remove(0);
    let name = &text[root.name];
    if name == "svg" || name.ends_with(":svg") {
        Ok(())
    } else {
        Err(AppError::new(
            ErrorCode::Validation,
            "This file isn't an SVG picture.",
        ))
    }
}

pub fn set_link(text: &str, region: usize, key: Option<&str>) -> Result<String, AppError> {
    let all = elements(text)?;
    let element = all.get(region).ok_or_else(|| {
        AppError::new(
            ErrorCode::Validation,
            "This region isn't in the map's SVG file any more.",
        )
    })?;
    let mut text = text.to_string();
    match (element.link(&text), key) {
        (Some(link), Some(key)) => text.replace_range(link.value.clone(), &encode(key)),
        (Some(link), None) => {
            let start = text[..link.name.start].trim_end().len();
            text.replace_range(start..link.end, "");
        }
        (None, Some(key)) => {
            text.insert_str(element.name.end, &format!(" {LINK}=\"{}\"", encode(key)));
        }
        (None, None) => {}
    }
    Ok(text)
}

pub fn replace_links(text: &str, from: &str, to: &str) -> Result<Option<String>, AppError> {
    if !text.contains(LINK) {
        return Ok(None);
    }
    let mut new = text.to_string();
    for element in elements(text)?.iter().rev() {
        if let Some(link) = element.link(text)
            && decode(&text[link.value.clone()]).trim().to_lowercase() == from
        {
            new.replace_range(link.value.clone(), &encode(to));
        }
    }
    Ok((new != text).then_some(new))
}
