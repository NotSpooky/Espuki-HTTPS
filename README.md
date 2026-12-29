# HTTPS for Espuki

This is an HTTPS client for Espuki, written with only the standard library. Use it to call web APIs and other services from your programs.

## Getting started

Add the library to your project:

```sh
espuki library add <folder> https https://github.com/NotSpooky/Espuki-HTTPS.git <commit>
```

Then you can make a request like this:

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

HTTPS only works in native programs. Use `espuki build`, and not `espuki run`.

## Making requests

| Function | Use it for |
| --- | --- |
| `get "https://..."`, `"POST" request to "https://..."` | a request with any method |
| `request with header "accept" "application/json"` | adding a header |
| `request with form [FormField [$name "code", $value code], ...]` | sending a form (`application/x-www-form-urlencoded`) |
| `request with json (json from value)` | sending JSON |
| `request with body bytes of type "application/pdf"` | sending any bytes |
| `request with the first 5000 bytes of path as its body of type "application/pdf"` | sending a file, or the start of it. The file isn't loaded in memory: 9 MB are enough to send 50 MB |
| `request with the parts [FormPart [$name "purpose", $value [$text "ocr"]], ...] between boundary` | sending a form with files (`multipart/form-data`). For a file, use `$file` with a `FormFile`. Choose the boundary at random, with only digits and letters |
| `request with token token` | signing in with a token |
| `request signed in as name with secret` | signing in with a name and a secret ("Basic" authentication) |

Invalid addresses and headers, like those with a line break, fail an assertion. If you got the address from somewhere else, check it first
with `https address written`, which is nothing for an invalid one. To include some text in an address, use `text for an address`.

## Reading the response

There are two ways to send a request:

* `answer to request within limits`, for your own servers
* `answer to request within limits from a public site`, for everything else. Most sites need this one. See [Encryption](#encryption).

With either of them you get a `Result of HttpsResponse or HttpsProblem`. There is only a problem if you didn't get any response. An error
like 404 is still a response, and you can see it in its status.

| Function | Value |
| --- | --- |
| `response $status`, `response $body` | the status and the bytes of the body |
| `response $warning` | the reason why the encryption is weaker than usual, or nothing |
| `header "content-type" of response` | a header. Write its name in lowercase |
| `text of response`, `json of response` | the body as text or JSON, or the reason why it isn't |
| `message of problem` | a description of the problem in one line. It has the name of the host, but not the address, the headers or the body, because there could be secrets in them |
| `problem is temporary` | whether it's worth trying again later. Be careful with requests that must only happen once: the first one may have worked |

For the limits, you can use `usual limits`, which are 30 seconds and 10,000,000 bytes, or choose your own:
`HttpsLimits [$milliseconds 5000, $bytes 100_000]`.

## Encryption

All connections use TLS 1.3 with TLS_AES_256_GCM_SHA384 and ML-KEM-1024 keys. If this isn't possible, you will get a problem. Weaker
encryption is never used unless you ask for it.

Most public sites don't have ML-KEM-1024 yet. With `from a public site`, X25519MLKEM768 is also accepted, and there will be a
`response $warning`. Don't use it for your own servers. If you forget it, the message of the problem will include
`encrypt _ for host _ even with x25519mlkem768`, which is the name of this option in the language.

A few sites have neither. For those, there is `answer to request within limits encrypting with {encrypt _ for host "login.example.com" even
with secp384r1}`. Anybody who records such a connection could read it in the future with a large quantum computer. Write the name of the host
in your code, and use this only for that host. From 2027-01-27 on, this is a compile error.

The certificate of the server must be valid for its host and signed by an authority that your system trusts. To trust another one, set the
environment variable `SSL_CERT_FILE`.

Responses that are larger than your limits are refused, and so are ambiguous ones, such as a response with two lengths.

We tried some hosts on 2026-12-27. These worked with `from a public site`: `accounts.google.com`, `oauth2.googleapis.com`,
`graph.facebook.com`, `api.mistral.ai`, `openrouter.ai`, `api-m.paypal.com` and `s3.eu-west-1.amazonaws.com`. These didn't:
`login.microsoftonline.com` and `graph.microsoft.com`.

## What's missing

* Redirects aren't followed. You will get the response with its status, such as "303 See Other".
* There are no cookies.
* There is a new connection for every request.
* You can't read a response before all of it has arrived.

## Development

To run the tests:

```sh
tests/run.sh <espuki>
```

You will need Node.js 24 and OpenSSL 3.5, or later versions. All the servers for the tests are on your own computer.
