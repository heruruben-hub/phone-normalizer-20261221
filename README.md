# Fastest Phone Normalizer

Entry for the make.fun "Fastest Phone Normalizer" bounty.

`main.ts` (run by Node.js 22) imports `norm.mjs`, which reads every
`<id>.in` file in the input directory (`MAKEFUN_INPUT_DIR`, falling
back to `/input`) and writes the matching `<id>.out` in the output
directory (`MAKEFUN_OUTPUT_DIR`, falling back to `/output`).

Each input line is one messy phone number; each output line is the
number in E.164 form or `INVALID`, following the brief's seven steps:
a trailing extension (`x`, `ext`, `ext.`, `extension`, `#`, then 1–6
digits) is validated and dropped; spaces, tabs, hyphens, dots,
slashes and round brackets are noise; `+`, `00` and `011` are the
international prefixes, ten bare digits starting 2–9 are a North
American number, and a bare trunk `0` is invalid; the calling code
must be one of the brief's 46, with its trunk prefix and allowed
national-number lengths (Italy keeps its leading 0, Nigeria allows 8
or 10 digits but not 9).

The implementation makes one pass over the input bytes into a single
output buffer — no per-line strings or regular expressions — because
the bounty is scored on CPU time among entries that pass every test.

## License

MIT; see `LICENSE`.
