# Model Law Library

Sourced model policies, enacted laws, pending bills, and programs you can copy or adapt, organized by topic.

**Search all of it:** https://civicworks.github.io/DemPlan/search/ (search by meaning or by keyword, filter by level, type, and year, and optionally get a short cited answer)

---

## Topics

| Topic | Folder | What's in it |
|-------|--------|--------------|
| **Employee ownership** | [eo/](./eo/) | ESOPs, employee ownership trusts, state EO centers, tax incentives for selling to employees, succession programs. Federal, state, and local. |
| **Worker co-ops** | [eo/coops/](./eo/coops/) | Worker cooperative statutes, city co-op development programs, model co-op ordinances, federal co-op financing. |
| **Immigration enforcement limits (REIN-ICE)** | [rein-ice/](./rein-ice/) | Sanctuary model policies, enacted city/county/state laws, agent ID requirements, city attorney existing authority. |
| **Community-owned utilities** | [community-owned/](./community-owned/) | Municipal and community-owned electric utilities. |

## How each topic is organized

Every topic folder follows the same pattern so you can find things the same way everywhere:

- `README.md` — what's here, a "Quick start: I want to…" table, and key concepts
- Numbered files by **level of government** (federal → state → county/city → local executive action), then **model legislation and toolkits**
- Inside each file, **newest first** (2026, 2025, 2024, then older foundations)
- Each law or program is one entry with the same fields: **Jurisdiction, Level, Type, Year, Status, Citation, Tags**, a plain-language "What it does," and full source links. See [eo/ENTRY-FORMAT.md](./eo/ENTRY-FORMAT.md).

Those fields are what the search page filters on, so new entries that follow the format show up in filtered searches automatically.

## Adding to the library

1. Put the entry in the right topic folder and level file, newest first.
2. Use the entry format above; include at least one checked source URL (official bill text or agency page when possible).
3. Push to `main`. A GitHub Action rebuilds the search index (`search/index.json`) automatically.

To rebuild the index or ask questions from the command line:

```bash
cd tools/search-index
npm install
node build.mjs                                   # rebuild search/index.json
node ask.mjs --search-only "worker co-op statute"   # just the matching sections
node ask.mjs "Which states give a tax credit for selling to employees?"   # cited answer (needs ANTHROPIC_API_KEY)
```

## Disclaimer

For information only. Consult legal counsel before implementing any policy. Laws change; verify current status before relying on any provision.
