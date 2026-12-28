# HTTPS for Espuki

A client that asks other systems over HTTPS, written in Espuki with only the standard library.

```espuki
import "https:https.espuki".

import "results".

# What the service says, or why there is nothing to show.
core {things in HttpsResponse $response} (Result of TerminalText) {
  ((response $status) equals 200) match [
    $true {text of response; match [$failed {failed with _}, $succeeded {succeeded with (TerminalText of _)}]},
    $false {failed because "The service does not have the things."}
  ]
}.

shell {main} Nothing {
  answer to ((get "https://api.example.com/things?page=2") with token "the token") within (usual limits) from a public site; match [
    $failed {throw (message of _)},
    $succeeded {things in _; match [$failed {throw (_ $message)}, $succeeded {print _}]}
  ]
}.
```

Copy the library into a project with `espuki library add <folder> https <address of this repository> <commit>`. Only native programs
(`espuki build`) can encrypt.

## Requests

| Function | What it makes |
| --- | --- |
| `get "https://..."`, `"POST" request to "https://..."` | a request with any method |
| `request with header "accept" "application/json"` | the same with one more header |
| `request with form [FormField [$name "code", $value code], ...]` | a form, as `application/x-www-form-urlencoded` |
| `request with json (json from value)` | a value as JSON |
| `request with body bytes of type "application/pdf"` | any bytes |
| `request with the first 5000 bytes of path as its body of type "application/pdf"` | the start of a file, or all of it with its size. It goes out while the program reads it, so 50 MB need 9 MB of memory |
| `request with the parts [FormPart [$name "purpose", $value [$text "ocr"]], ...] between boundary` | a form that can have files, as `multipart/form-data`. `$file` takes a `FormFile`, whose file goes out as above. The boundary is a text of digits and letters that you choose at random |
| `request with token token` | the token that a service gave |
| `request signed in as name with secret` | a name with its secret ("Basic") |

An address or a header that nobody should send, such as one with a line break, fails an assertion. `text for an address` writes a text that
goes inside an address. When the address comes from outside, check it first with `https address written`, which gives nothing for a wrong one.

## Answers

`answer to request within limits` gives a `Result of HttpsResponse or HttpsProblem`, and so does `answer to request within limits from a public site`,
which most sites of others need today (see "Security"). An answer with a status such as 404 is an answer. A problem
means that there was none.

| Function | What it gives |
| --- | --- |
| `response $status`, `response $body` | the number and the bytes |
| `response $warning` | why the keys of the connection are weaker than the ones of ML-KEM-1024, or nothing |
| `header "content-type" of response` | the value of a header, by its name in lowercase |
| `text of response`, `json of response` | the body, or why it is not that |
| `message of problem` | the problem in one line, with the host and without the address, the headers or the body, which can have secrets |
| `problem is temporary` | whether the same request can work later. The other side can have done it already, so do not repeat one that must happen only once |

`usual limits` are 30 seconds and 10,000,000 bytes for the body. `HttpsLimits [$milliseconds 5000, $bytes 100_000]` sets others.

## Security

- The connection is TLS 1.3 with TLS_AES_256_GCM_SHA384 and keys from ML-KEM-1024. A server without them gives a problem, and the client never
  tries a weaker encryption by itself.
- `answer to request within limits from a public site` also takes the keys of X25519MLKEM768, which are weaker, from a site that has nothing better.
  `response $warning` then says so. Do not use it for a server of your own. The problem of `answer to request within limits` with such a site names
  `encrypt _ for host _ even with x25519mlkem768`, which are the words of the language for the same.
- `answer to request within limits encrypting with {encrypt _ for host "login.example.com" even with secp384r1}` is for a server that cannot do better.
  Such a connection has no protection against somebody who keeps a copy of it until a large quantum computer reads it. Write the name of the host in the
  code, and only for the requests to it. These words of the language stop to compile on 2027-01-27, so they are in the program that needs them and
  not in this library.
- The certificate of the server must be for the name of the host, and the system must trust its authority. The variable `SSL_CERT_FILE` of the
  environment can name other authorities, as the tests do.
- The client reads at most as many bytes as the limits say, and refuses answers whose form is not clear, such as one with two lengths.

On 2026-12-27, these hosts accepted the encryption of `from a public site`: `accounts.google.com`, `oauth2.googleapis.com`, `graph.facebook.com`, `api.mistral.ai`,
`openrouter.ai`, `api-m.paypal.com` and `s3.eu-west-1.amazonaws.com`. `login.microsoftonline.com` and `graph.microsoft.com` did not.

## What it does not have

- Redirections: an answer such as "303 See Other" arrives as it is.
- Cookies, and a connection for several requests.
- Answers in pieces while they arrive.

## Tests

`tests/run.sh <espuki>` runs every check against servers of this computer: answers in every form, also one byte at a time, large and broken ones,
servers that never answer, and servers with another authority or a weaker encryption.
