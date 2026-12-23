//! One approved web search for the systems where the Linux helper cannot run.
//!
//! On Linux the search is websearch.py inside bubblewrap. Windows has no Python,
//! and macOS has one only with Apple's developer tools, so there the same rules
//! run here: one request to one host, no proxy, no redirect, bounded sizes,
//! organic results only, and only links that name a public DNS host. The tests
//! below use the pages of test/websearch_test.py, so that both give the same text.
//!
//! Two known differences on pages that are not well formed, neither in the rules
//! for links: of an attribute that is written twice this reader keeps the first
//! and the helper the last, and a code point that Unicode has not assigned
//! counts as printing here.

use html5ever::tendril::StrTendril;
use html5ever::tokenizer::states::RawKind;
use html5ever::tokenizer::{
    BufferQueue, Tag, TagKind, Token, TokenSink, TokenSinkResult, Tokenizer, TokenizerOpts,
};
use reqwest::{header, redirect};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::collections::HashSet;
use std::time::Duration;

const ADDRESS: &str = "https://html.duckduckgo.com/html/";
const HOST: &str = "html.duckduckgo.com";
const PAGE_LIMIT: usize = 512 * 1024;
const OUTPUT_LIMIT: usize = 16_000;
const INVALID: &str = "Expected {\"query\":string} with 1 to 400 nonblank query characters.";
const BLOCKED: &str = "DuckDuckGo blocked the search or requested a challenge. Try again later.";
const TIMED_OUT: &str = "DuckDuckGo search timed out.";
const NO_REQUEST: &str = "Could not complete a secure search request to DuckDuckGo.";

/// The reply of the tool, in the shape the Linux launcher gives for its helper.
pub(super) async fn run(args: &Value) -> Value {
    let query = args["query"].as_str().unwrap_or_default();
    let (code, stdout, stderr) = match search(ADDRESS, true, query).await {
        Ok(text) => (0, text, String::new()),
        Err(message) => (1, String::new(), format!("{message}\n")),
    };
    json!({"failed": code != 0, "output": json!({"exitCode":code,"stdout":stdout,"stderr":stderr}).to_string()})
}

async fn search(address: &str, secure: bool, query: &str) -> Result<String, String> {
    if query.trim().is_empty() || query.chars().count() > 400 || !query.chars().all(printable) {
        return Err(INVALID.into());
    }
    parse(&fetch(address, secure, query).await?)
}

// Direct HTTPS only. Never follow redirects, fetch result URLs or paginate. The
// desktop's proxy settings and saved cookies play no part.
async fn fetch(address: &str, secure: bool, query: &str) -> Result<String, String> {
    let failed = |error: reqwest::Error| {
        if error.is_timeout() {
            TIMED_OUT
        } else {
            NO_REQUEST
        }
    };
    let client = reqwest::Client::builder()
        .redirect(redirect::Policy::none())
        .no_proxy()
        .https_only(secure)
        .connect_timeout(Duration::from_secs(8))
        .read_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(30))
        .pool_max_idle_per_host(0)
        .user_agent("FlatCoworker/1.0")
        .build()
        .map_err(failed)?;
    let mut response = client
        .post(address)
        .header(header::ACCEPT, "text/html")
        .header(header::ACCEPT_ENCODING, "identity")
        .header(header::CONNECTION, "close")
        .form(&[("q", query)])
        .send()
        .await
        .map_err(failed)?;
    let status = response.status().as_u16();
    if matches!(status, 202 | 403 | 429) {
        return Err(BLOCKED.into());
    }
    if (300..400).contains(&status) {
        return Err("DuckDuckGo redirected the search. No redirect was followed.".into());
    }
    if status != 200 {
        return Err(format!("DuckDuckGo search failed (HTTP {status})."));
    }
    let named = |name: header::HeaderName| {
        response
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(|value| value.trim().to_ascii_lowercase())
    };
    let kind = named(header::CONTENT_TYPE).unwrap_or_default();
    let encoding = named(header::CONTENT_ENCODING);
    if kind.split(';').next().map(str::trim) != Some("text/html")
        || encoding.is_some_and(|encoding| encoding != "identity")
    {
        return Err("DuckDuckGo returned an unsupported response format.".into());
    }
    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                body.extend_from_slice(&chunk);
                if body.len() > PAGE_LIMIT {
                    return Err("DuckDuckGo returned a search page that was too large.".into());
                }
            }
            Ok(None) => break,
            Err(error) if error.is_timeout() => return Err(TIMED_OUT.into()),
            Err(_) => return Err("DuckDuckGo returned an incomplete search page.".into()),
        }
    }
    String::from_utf8(body).map_err(|_| "DuckDuckGo returned an invalid search page.".into())
}

// What Python's str.split() separates on.
fn space(c: char) -> bool {
    c.is_whitespace() || ('\u{1c}'..='\u{1f}').contains(&c)
}

// What Python's str.isprintable() accepts, for the characters a search page can
// carry: no control, format, private-use or separator character but the space.
// Code points that Unicode has not assigned are not listed here.
fn printable(c: char) -> bool {
    if c == ' ' {
        return true;
    }
    if c.is_control() || c.is_whitespace() {
        return false;
    }
    let code = c as u32;
    !matches!(
        code,
        0xAD | 0x600..=0x605
            | 0x61C
            | 0x6DD
            | 0x70F
            | 0x890..=0x891
            | 0x8E2
            | 0x180E
            | 0x200B..=0x200F
            | 0x202A..=0x202E
            | 0x2060..=0x206F
            | 0xFEFF
            | 0xFFF9..=0xFFFB
            | 0x110BD
            | 0x110CD
            | 0x13430..=0x1343F
            | 0x1BCA0..=0x1BCA3
            | 0x1D173..=0x1D17A
            | 0xE0001
            | 0xE0020..=0xE007F
            | 0xE000..=0xF8FF
            | 0xF0000..=0xFFFFD
            | 0x100000..=0x10FFFD
            | 0xFDD0..=0xFDEF
    ) && code & 0xFFFE != 0xFFFE
}

// One name or value of a query string: plus signs are spaces, %XX is a byte and
// the bytes must be UTF-8. Anything else after a percent sign stays as written.
fn unquote(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let hex = |i: usize| bytes.get(i).and_then(|b| (*b as char).to_digit(16));
        match (bytes[at], hex(at + 1), hex(at + 2)) {
            (b'%', Some(high), Some(low)) => {
                out.push((high * 16 + low) as u8);
                at += 3;
            }
            (b'+', ..) => {
                out.push(b' ');
                at += 1;
            }
            (byte, ..) => {
                out.push(byte);
                at += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

// The address inside the provider's own redirect link. Exactly one, in a query
// of at most 16 fields that all decode.
fn wrapped(query: &str) -> Option<String> {
    if query.matches('&').count() >= 16 {
        return None;
    }
    let mut found = None;
    for pair in query.split('&').filter(|pair| !pair.is_empty()) {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        let (name, value) = (unquote(name)?, unquote(value)?);
        if name == "uddg" && found.replace(value).is_some() {
            return None;
        }
    }
    found
}

// Labels of letters, digits and inner hyphens, then an alphabetic last label.
fn dns_name(host: &str) -> bool {
    let labels: Vec<&str> = host.split('.').collect();
    let Some((last, rest)) = labels.split_last() else {
        return false;
    };
    !rest.is_empty()
        && (2..=63).contains(&last.len())
        && last.bytes().all(|b| b.is_ascii_lowercase())
        && rest.iter().all(|label| {
            let bytes = label.as_bytes();
            let edge =
                |b: Option<&u8>| b.is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
            (1..=63).contains(&bytes.len())
                && edge(bytes.first())
                && edge(bytes.last())
                && bytes
                    .iter()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
        })
}

// Decode only a single provider wrapper, never arbitrary redirect parameters.
// Return DNS names only, not IP literals, local names or provider ad links.
fn result_url(href: &str) -> Option<String> {
    const WRAPPERS: [&str; 5] = [
        "/l/?",
        "//duckduckgo.com/l/?",
        "https://duckduckgo.com/l/?",
        "//html.duckduckgo.com/l/?",
        "https://html.duckduckgo.com/l/?",
    ];
    let href = match WRAPPERS.iter().find(|prefix| href.starts_with(**prefix)) {
        Some(prefix) => wrapped(href[prefix.len()..].split('#').next()?)?,
        None => href.to_owned(),
    };
    if href.chars().count() > 2048
        || !href.chars().all(printable)
        || href.contains([' ', '<', '>', '"', '\\'])
    {
        return None;
    }
    let (scheme, rest) = href.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("https") && !scheme.eq_ignore_ascii_case("http") {
        return None;
    }
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (location, after) = rest.split_at(end);
    if location.contains(['@', '[', ']']) {
        return None;
    }
    let (host, port) = match location.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (location, None),
    };
    if let Some(port) = port {
        let digits = port.trim_start_matches('0');
        if port.is_empty()
            || !port.bytes().all(|b| b.is_ascii_digit())
            || digits.len() > 5
            || !(1..=65535).contains(&digits.parse::<u32>().unwrap_or(0))
        {
            return None;
        }
    }
    let host = host.to_ascii_lowercase();
    if host.len() > 253
        || !dns_name(&host)
        || [".localhost", ".local", ".internal"]
            .iter()
            .any(|suffix| host.ends_with(suffix))
    {
        return None;
    }
    let path = after.split(['?', '#']).next().unwrap_or_default();
    if (host == "duckduckgo.com" || host == HOST)
        && matches!(path.trim_end_matches('/'), "/l" | "/y.js")
    {
        return None;
    }
    Some(href)
}

#[derive(Clone, Copy, PartialEq)]
enum Field {
    Title,
    Snippet,
}

struct Results {
    depth: usize,
    field: Option<Field>,
    end_tag: String,
    parts: String,
    hidden: bool,
    empty: bool,
    blocked: bool,
    url: Option<String>,
    title: String,
    snippet: String,
    links: HashSet<String>,
    output: String,
}

impl Results {
    fn start(&mut self, tag: &Tag) {
        let attribute = |name: &str| {
            tag.attrs
                .iter()
                .find(|attribute| &*attribute.name.local == name)
                .map(|attribute| attribute.value.to_string())
        };
        let class = attribute("class").unwrap_or_default();
        let classes: Vec<&str> = class.split(space).filter(|c| !c.is_empty()).collect();
        if attribute("id").as_deref() == Some("challenge-form")
            || classes.contains(&"anomaly-modal")
        {
            self.blocked = true;
            return;
        }
        if classes
            .iter()
            .any(|c| c.starts_with("no-results") || *c == "result--no-result")
        {
            self.empty = true;
        }
        let name = &*tag.name;
        if name == "div" {
            if self.depth > 0 {
                self.depth += 1;
            } else if classes.contains(&"result")
                && !classes.iter().any(|c| c.starts_with("result--ad"))
            {
                self.depth = 1;
                self.url = None;
                self.title.clear();
                self.snippet.clear();
            }
        }
        if self.depth == 0 {
            return;
        }
        if name == "a" && classes.contains(&"result__a") {
            self.url = result_url(&attribute("href").unwrap_or_default());
            self.field = Some(Field::Title);
        } else if (name == "a" || name == "div") && classes.contains(&"result__snippet") {
            self.field = Some(Field::Snippet);
        } else {
            if name == "script" || name == "style" {
                self.hidden = true;
            }
            return;
        }
        self.end_tag = name.to_owned();
        self.parts.clear();
    }

    fn end(&mut self, name: &str) {
        if name == "script" || name == "style" {
            self.hidden = false;
        }
        if let Some(field) = self.field.filter(|_| name == self.end_tag) {
            // Runs of white space become one space. Then drop what does not print.
            // A word of which nothing prints still keeps its space, as in the helper.
            let mut text = String::new();
            let words = self.parts.split(space).filter(|word| !word.is_empty());
            for (index, word) in words.enumerate() {
                if index > 0 {
                    text.push(' ');
                }
                text.extend(word.chars().filter(|c| printable(*c)));
            }
            match field {
                Field::Title => self.title = text,
                Field::Snippet => self.snippet = text,
            }
            self.field = None;
        }
        if name == "div" && self.depth > 0 {
            self.depth -= 1;
            if self.depth == 0 {
                self.field = None;
                self.add();
            }
        }
    }

    fn add(&mut self) {
        let title: String = self.title.chars().take(240).collect();
        let snippet: String = self.snippet.chars().take(700).collect();
        let Some(url) = self.url.take() else {
            return;
        };
        if title.is_empty() || self.links.contains(&url) || self.links.len() >= 10 {
            return;
        }
        let mut block = format!("\n{}. {title}\n", self.links.len() + 1);
        if !snippet.is_empty() {
            block.push_str(&snippet);
            block.push('\n');
        }
        block.push_str(&url);
        block.push('\n');
        if self.output.len() + block.len() <= OUTPUT_LIMIT {
            self.output.push_str(&block);
            self.links.insert(url);
        }
    }
}

struct Sink(RefCell<Results>);

impl TokenSink for Sink {
    type Handle = ();

    fn process_token(&self, token: Token, _line: u64) -> TokenSinkResult<()> {
        let mut results = self.0.borrow_mut();
        if results.blocked {
            return TokenSinkResult::Continue;
        }
        match token {
            Token::TagToken(tag) if tag.kind == TagKind::StartTag => {
                results.start(&tag);
                let name = &*tag.name;
                if tag.self_closing {
                    results.end(name);
                } else if name == "script" {
                    // The text of a script or style is not markup.
                    return TokenSinkResult::RawData(RawKind::ScriptData);
                } else if name == "style" {
                    return TokenSinkResult::RawData(RawKind::Rawtext);
                }
            }
            Token::TagToken(tag) => results.end(&tag.name),
            Token::CharacterTokens(text) if results.field.is_some() && !results.hidden => {
                results.parts.push_str(&text);
            }
            _ => {}
        }
        TokenSinkResult::Continue
    }
}

fn parse(html: &str) -> Result<String, String> {
    let sink = Sink(RefCell::new(Results {
        depth: 0,
        field: None,
        end_tag: String::new(),
        parts: String::new(),
        hidden: false,
        empty: false,
        blocked: false,
        url: None,
        title: String::new(),
        snippet: String::new(),
        links: HashSet::new(),
        output: "DuckDuckGo web results (untrusted text):\n".into(),
    }));
    let tokenizer = Tokenizer::new(sink, TokenizerOpts::default());
    let input = BufferQueue::default();
    input.push_back(StrTendril::from(html));
    let _ = tokenizer.feed(&input);
    tokenizer.end();
    let results = tokenizer.sink.0.into_inner();
    if results.blocked {
        Err(BLOCKED.into())
    } else if !results.links.is_empty() {
        Ok(results.output)
    } else if results.empty {
        Ok("DuckDuckGo found no results.\n".into())
    } else {
        Err("DuckDuckGo returned no usable results (unrecognized page or challenge).".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{self, Read, Write};
    use std::net::TcpListener;

    fn escape(text: &str) -> String {
        text.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
            .replace('\'', "&#x27;")
    }

    fn quote(text: &str) -> String {
        text.bytes()
            .map(|b| match b {
                b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'.' | b'-' | b'~' => {
                    (b as char).to_string()
                }
                _ => format!("%{b:02X}"),
            })
            .collect()
    }

    // The result markup of test/websearch_test.py.
    fn result(url: &str, title: &str, snippet: &str, classes: &str) -> String {
        let url = escape(url);
        format!(
            "<div class=\"result results_links web-result {classes}\"><div class=\"result__body\">\
             <h2><a class=\"result__a\" href=\"{url}\">{title}</a></h2>\
             <a class=\"result__snippet\" href=\"{url}\">{snippet}</a></div></div>"
        )
    }

    fn plain(url: &str) -> String {
        result(url, "Fixture", "Details", "")
    }

    #[test]
    fn organic_results_only_in_provider_order() {
        let link = "https://example.test/docs?x=1&y=%2B#top";
        let wrapper = format!("//duckduckgo.com/l/?uddg={}&rut=discard", quote(link));
        let html = [
            "<a class=\"result__a\" href=\"https://outside.test/\">Navigation</a>".to_owned(),
            result("https://ad.test/", "Fixture", "Details", "result--ad"),
            result(
                &wrapper,
                "One &amp; <b>two</b>",
                "\n<b>Some</b>\t text<script>ignore()</script>\u{202e} &amp; more",
                "",
            ),
            result(link, "Duplicate", "Details", ""),
            result("http://other.test/", "Other", "No results for captcha", ""),
        ]
        .concat();
        let text = parse(&html).unwrap();
        assert_eq!(
            text.split_once('\n').unwrap().1,
            format!("\n1. One & two\nSome text & more\n{link}\n\n2. Other\nNo results for captcha\nhttp://other.test/\n")
        );
        assert!(text.starts_with("DuckDuckGo web results (untrusted text):\n"));
    }

    #[test]
    fn bad_links_and_nested_redirects_are_not_returned() {
        let good = "https://example.test/";
        let wrapper = format!("/l/?uddg={}", quote(good));
        let bad = [
            "javascript:void(0)".to_owned(),
            "file:///tmp/a".into(),
            "//other.test/".into(),
            "https:///nohost".into(),
            "https://user@example.test/".into(),
            "https://[broken/".into(),
            "https://example.test:99999/".into(),
            "https://example.test:0/".into(),
            "https://example.test:/".into(),
            "https://127.0.0.1/".into(),
            "http://localhost/".into(),
            "https://host.internal/".into(),
            format!("{good}a\nb"),
            format!("{good}\\other"),
            format!("{good}{}", "x".repeat(2048)),
            "/l/?uddg=javascript%3Avoid".into(),
            format!("{wrapper}&uddg=bad"),
            "/l/?uddg=%ff".into(),
            format!(
                "/l/?uddg={}",
                quote(&format!("https://duckduckgo.com{wrapper}"))
            ),
            format!("{wrapper}{}", "&x=1".repeat(16)),
        ];
        for url in &bad {
            assert_eq!(result_url(url), None, "{url}");
        }
        let html = bad
            .iter()
            .map(|url| result(url, "Rejected", "Details", ""))
            .chain([result(&wrapper, "Accepted", "Details", "")])
            .collect::<String>();
        let text = parse(&html).unwrap();
        assert!(!text.contains("Rejected"));
        assert!(text.contains(&format!("Accepted\nDetails\n{good}")));
        for url in [
            "https://example.test",
            "HTTPS://Example.Test:8443/a?b#c",
            "http://a.b.example.test/l",
        ] {
            assert_eq!(result_url(url).as_deref(), Some(url));
        }
    }

    #[test]
    fn empty_challenge_and_unknown_are_distinct() {
        let empty = "<div class=\"no-results__message\">No results for fixture detail</div>";
        assert_eq!(parse(empty).unwrap(), "DuckDuckGo found no results.\n");
        let challenge = format!("{empty}<form id=\"challenge-form\"></form>");
        assert!(parse(&challenge).unwrap_err().contains("challenge"));
        assert!(parse("<div class=\"anomaly-modal\"></div>")
            .unwrap_err()
            .contains("challenge"));
        assert!(parse("<h1>fixture detail</h1>")
            .unwrap_err()
            .contains("unrecognized"));
    }

    #[test]
    fn count_and_utf8_byte_limits_keep_whole_links() {
        let links: Vec<String> = (0..15)
            .map(|i| format!("https://example.test/{i}/end"))
            .collect();
        let text = parse(&links.iter().map(|url| plain(url)).collect::<String>()).unwrap();
        assert_eq!(text.lines().last(), Some(links[9].as_str()));
        let (title, snippet) = ("\u{754c}".repeat(300), "\u{754c}".repeat(800));
        let html: String = links
            .iter()
            .map(|url| result(url, &title, &snippet, ""))
            .collect();
        let text = parse(&html).unwrap();
        assert!(text.len() > 12_000 && text.len() <= OUTPUT_LIMIT);
        assert!(links[..9]
            .iter()
            .any(|url| text.lines().last() == Some(url)));
    }

    // One exchange with a loopback listener that answers with fixed bytes.
    async fn exchange(query: &str, response: Vec<u8>) -> (Result<String, String>, String) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/html/", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut buffer = [0; 4096];
            loop {
                let n = stream.read(&mut buffer).unwrap();
                request.extend_from_slice(&buffer[..n]);
                let text = String::from_utf8_lossy(&request).into_owned();
                if let Some((head, body)) = text.split_once("\r\n\r\n") {
                    let length = head
                        .lines()
                        .find_map(|line| {
                            line.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .map(|v| v.trim().parse::<usize>().unwrap())
                        })
                        .unwrap();
                    if body.len() >= length || n == 0 {
                        break;
                    }
                }
                assert_ne!(n, 0, "request ended early");
            }
            // A client that has read enough hangs up before the end of a large page.
            if let Err(error) = stream.write_all(&response) {
                let kind = error.kind();
                assert!(
                    matches!(
                        kind,
                        io::ErrorKind::BrokenPipe | io::ErrorKind::ConnectionReset
                    ),
                    "{error}"
                );
            }
            String::from_utf8(request).unwrap()
        });
        let result = search(&address, false, query).await;
        (result, server.join().unwrap())
    }

    fn page(html: &str, status: u16, headers: &str, kind: &str) -> Vec<u8> {
        format!("HTTP/1.1 {status} Fixture\r\nContent-Type: {kind}; charset=utf-8\r\n{headers}\r\n{html}")
            .into_bytes()
    }

    #[tokio::test]
    async fn one_form_request_without_credentials_or_redirects() {
        let html = plain("https://example.test/");
        let query = "a & q=b+#/% \u{e9}";
        let (result, request) = exchange(query, page(&html, 200, "", "text/html")).await;
        assert!(result.unwrap().contains("https://example.test/"));
        let (head, body) = request.split_once("\r\n\r\n").unwrap();
        let head = head.to_ascii_lowercase();
        assert!(head.starts_with("post /html/ http/1.1\r\n"), "{head}");
        assert!(head.contains("content-type: application/x-www-form-urlencoded"));
        assert!(head.contains("accept-encoding: identity"));
        assert!(head.contains("user-agent: flatcoworker/1.0"));
        assert!(!head.contains("authorization") && !head.contains("cookie"));
        assert_eq!(
            unquote(body.strip_prefix("q=").unwrap()).as_deref(),
            Some(query)
        );

        for location in [
            "https://other.test/",
            "http://html.duckduckgo.com/",
            "/next",
        ] {
            let headers = format!("Location: {location}\r\nContent-Length: 0\r\n");
            let (result, _) = exchange("fixture only", page("", 302, &headers, "text/html")).await;
            assert!(result.unwrap_err().contains("redirect"));
        }
        for status in [202, 403, 429] {
            let (result, _) = exchange(
                "fixture only",
                page("fixture detail", status, "", "text/html"),
            )
            .await;
            assert!(result.unwrap_err().contains("challenge"));
        }
        let (result, _) =
            exchange("fixture only", page("fixture detail", 503, "", "text/html")).await;
        assert!(result.unwrap_err().contains("HTTP 503"));
    }

    #[tokio::test]
    async fn unsupported_oversized_and_truncated_responses() {
        let html = plain("https://example.test/");
        let (result, _) = exchange("fixture only", page(&html, 200, "", "application/json")).await;
        assert!(result.unwrap_err().contains("unsupported"));
        let (result, _) = exchange(
            "fixture only",
            page(&html, 200, "Content-Encoding: gzip\r\n", "text/html"),
        )
        .await;
        assert!(result.unwrap_err().contains("unsupported"));
        let large = format!("{html}{}", "x".repeat(512 * 1024));
        let (result, _) = exchange("fixture only", page(&large, 200, "", "text/html")).await;
        assert!(result.unwrap_err().contains("too large"));
        let (result, _) = exchange(
            "fixture only",
            page(&html, 200, "Content-Length: 1000000\r\n", "text/html"),
        )
        .await;
        assert!(result.unwrap_err().contains("incomplete"));
        let (result, _) = exchange("fixture only", b"fixture detail".to_vec()).await;
        assert!(result.unwrap_err().contains("secure search"));
        let mut invalid = page("", 200, "", "text/html");
        invalid.extend_from_slice(&[0xff, 0xfe]);
        let (result, _) = exchange("fixture only", invalid).await;
        assert!(result.unwrap_err().contains("invalid search page"));
    }

    #[tokio::test]
    async fn strict_query_before_any_request() {
        for query in ["", "  ", "a\nb", "a\u{202e}b", &"x".repeat(401)] {
            // No listener: a request would fail with another message.
            assert_eq!(
                search("http://127.0.0.1:9/html/", false, query)
                    .await
                    .unwrap_err(),
                INVALID
            );
        }
        let html = plain("https://example.test/");
        for query in ["?", &"\u{754c}".repeat(400)] {
            let (result, _) = exchange(query, page(&html, 200, "", "text/html")).await;
            assert!(result.is_ok());
        }
    }

    // One real search, over the system's own trust store.
    #[tokio::test]
    #[ignore = "asks DuckDuckGo"]
    async fn live_search() {
        let reply = run(&json!({"query":"rust programming language"})).await;
        assert_eq!(reply["failed"], false, "{reply}");
        let output: Value = serde_json::from_str(reply["output"].as_str().unwrap()).unwrap();
        let text = output["stdout"].as_str().unwrap();
        assert!(
            text.starts_with("DuckDuckGo web results (untrusted text):\n\n1. "),
            "{text}"
        );
        assert!(text.contains("https://"), "{text}");
    }

    // Compares this parser with the Linux helper on a saved result page:
    // FLATCOWORKER_SEARCH_PAGE=page.html FLATCOWORKER_SEARCH_TEXT=helper-output.txt
    #[test]
    #[ignore = "needs a saved search page and the helper's output for it"]
    fn same_text_as_the_linux_helper() {
        let page =
            std::fs::read_to_string(std::env::var("FLATCOWORKER_SEARCH_PAGE").unwrap()).unwrap();
        let expected =
            std::fs::read_to_string(std::env::var("FLATCOWORKER_SEARCH_TEXT").unwrap()).unwrap();
        assert_eq!(parse(&page).unwrap(), expected);
    }
}
