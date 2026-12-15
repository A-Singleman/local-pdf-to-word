# Contributing

Start with a reproducible case. For a conversion problem, try the nearest [fictional fixture](tests/README.md) in both editions. Include the mode, warning, affected page, browser, operating system and document reader. Use [private reporting](SECURITY.md) for a suspected disclosure.

1. Build with Node 24.22.3 and npm 11.19.1 using `npm ci`, `npm run build` and `npm run verify`.
2. Keep the change focused. Add an assertion for the failure and a control for an unaffected page. Never branch on a sample filename or known test string.
3. Run the [browser and rendering suite](tests/README.md) and `python tests/check_figure.py`. Report what passed, what changed and any environment you could not verify. For reader-specific fixes, identify the real reader and version.
4. Check both standalone and loopback conversions without network access during conversion. Review all DOCX parts for hidden data and inspect images with overlays.
5. For dependency updates, refresh the lock, pinned notices, [inventory](docs/DEPENDENCIES.md) and SBOM. Explain new rights or data flows. Leave generated builds, local reports, private originals and machine configuration out of commits.

Submit only work you are authorized to contribute. Code intentionally submitted for inclusion is governed by section 5 of [Apache-2.0](LICENSE) unless explicitly stated otherwise. Identify the origin and rights of any new non-code material separately. Do not assume permission to contribute logos, copied documents or third-party screenshots. See [rights](RIGHTS.md).
