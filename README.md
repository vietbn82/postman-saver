# postman_saver

Capture Postman request/response pairs to disk.

## Run

```powershell
.\start.ps1                      # foreground, Ctrl+C to stop
.\start.ps1 -Background          # detached, logs to sink.log, PID in sink.pid
.\start.ps1 -Stop                # stop a detached sink
.\start.ps1 -Port 4000
.\start.ps1 -Config .\config.qa.json
```

`start.ps1` checks node is on PATH, validates the config JSON, refuses to start
twice or on a busy port, and in `-Background` mode verifies `/health` before
reporting success.

Without the wrapper:

```powershell
node sink.js                             # reads config.json
$env:CONFIG="other.json"; node sink.js   # alternate config
$env:PORT="4000"; node sink.js           # port override
```

Then paste `postman-post-response.js` into Postman:
**Collection -> Scripts -> Post-response** (collection level = every request).

## config.json

| Key | Meaning |
|---|---|
| `port` | Listen port (env `PORT` wins) |
| `outputDir` | Directory template, tokens allowed. Use `/` separators |
| `requestFile` | Request file-name template. `null`/`""` = don't write request file |
| `responseFile` | Response file-name template. `null`/`""` = don't write response file |
| `timestampFormat` | `YYYY MM DD HH mm ss SSS` |
| `timezone` | `local` or `utc` |
| `folderSeparator` | Joins nested Postman folders (`Auth-OAuth`) |
| `maxBodyMB` | Reject payloads larger than this |
| `pretty` | Indent written JSON |

### Tokens

`{timestamp}` `{collection}` `{folder}` `{request}` `{method}` `{code}`

Usable in `outputDir` and in both file-name templates.

Examples:

```json
"outputDir": "C:/WS/postman_saver/data/{collection}/{folder}",
"requestFile": "{timestamp}_{method}_{request}_Request.json",
"responseFile": "{timestamp}_{code}_{request}_Response.json"
```

## Output

```
C:\WS\postman_saver\data\My_API\
    20260820_213355_Auth-OAuth_Login_User_Request.json
    20260820_213355_Auth-OAuth_Login_User_Response.json
```

- Request and response of one call share the same timestamp.
- Empty `{folder}` (request at collection root) collapses the extra separator.
- Name collision gets `-2`, `-3`, ... before `.json`.
- Illegal Windows chars and whitespace in token values become `_`; values are
  truncated at 80 chars and cannot escape the output directory.

## Notes

- Postman **Desktop** only - the web client cannot reach `127.0.0.1` without the Desktop Agent.
- `pm.execution.location` needs Postman v11+. Older builds fall back to a
  `collectionName` collection variable and an empty folder token.
- `GET /health` returns the active config path and output template.
