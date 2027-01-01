# Infrastructure (Terraform)

- `main.tf` static site: private S3 + CloudFront (HTTPS) + cost alert
- `online.tf` multiplayer: Lambda (public URL) + DynamoDB table
- `lambda/` server code (`handler.mjs` logic, `index.mjs` DynamoDB); `game/` and `mappa.json` are copied by `prepare.sh`

## Resource names (prefix = `var.name`, default `valsesia-board-game`)
| Resource | Name |
|---|---|
| S3 site bucket | `valsesia-board-game-site-<6 hex>` |
| CloudFront | comment `valsesia-board-game`, OAC `valsesia-board-game-oac` |
| DynamoDB table | `valsesia-board-game-games` |
| Lambda / IAM role / log group | `valsesia-board-game-online`, `valsesia-board-game-lambda`, `/aws/lambda/valsesia-board-game-online` |
| Budget | `valsesia-board-game-monthly` |

Every taggable resource gets `Project=<name>` and `ManagedBy=terraform` (provider `default_tags`); add more with `extra_tags`.

## State in your own S3 bucket
    cp backend.hcl.example backend.hcl      # fill in the bucket you created by hand
    terraform init -backend-config=backend.hcl
The bucket needs versioning (recommended) and block-public-access. Locking: `use_lockfile = true` (Terraform >= 1.10) or a DynamoDB lock table.

## Deploy
    ./deploy.sh you@example.com      # first time; afterwards ./deploy.sh
It prints the site address. The game is built with the server address (`VITE_API`), so the site shows "Gioca online".

## Try multiplayer locally (no AWS)
    ./prepare.sh && node lambda/server-locale.mjs      # server on :8787, data in memory
    cd ../app && npm run dev                              # open http://localhost:5173/?api=http://localhost:8787

## Server tests
    ./prepare.sh && node lambda/test.mjs
