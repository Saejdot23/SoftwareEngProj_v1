# Deploying UniVerse

Phase 1 target: **one container** carrying the API and the built client, plus a managed MongoDB.
Section references (§) point at `projectProposal.pdf`.

---

## The one-command deploy

```bash
# From universe/
docker build -t universe:staging .
docker run --rm -p 5000:5000 \
  -e MONGODB_URI="<your Atlas URI>" \
  -e JWT_ACCESS_SECRET="$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")" \
  -e JWT_REFRESH_SECRET="$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")" \
  -e CLIENT_URL="http://localhost:5000" \
  universe:staging
```

The app is then at `http://localhost:5000` — client and API on one origin. Verify with:

```bash
npm --prefix server run smoke -- http://localhost:5000
```

`MONGODB_URI` is **required in the image**. `mongodb-memory-server` is a devDependency and is
excluded by `npm ci --omit=dev`, so there is no local-database fallback in a container — by design,
since a container's filesystem is not a place to keep pilot data.

---

## Pipeline

| Workflow | Trigger | Does |
|---|---|---|
| `.github/workflows/ci.yml` | every PR, every push to `main` | server tests, client lint + build |
| `.github/workflows/deploy-staging.yml` | CI success on `main`, or manual | builds the image, pushes to GHCR, triggers the host, smoke-tests |

CD is gated on CI's conclusion, so a red build cannot reach staging (§5.4).

### Secrets to set

| Secret | Needed for | Notes |
|---|---|---|
| `STAGING_DEPLOY_HOOK_URL` | the deploy step | Render / Railway / Fly / Koyeb all expose a deploy hook URL |
| `STAGING_BASE_URL` | the post-deploy smoke test | e.g. `https://universe-staging.onrender.com` |

Without them the pipeline still builds and publishes the image, and warns that nothing was
deployed. That is deliberate: CD is wired end to end, and choosing a host is the last step rather
than a blocker.

### Environment variables on the host

| Variable | Required | Notes |
|---|---|---|
| `MONGODB_URI` | **yes** | Managed MongoDB (Atlas). Never commit it. |
| `JWT_ACCESS_SECRET` | **yes** | Fresh random value per environment |
| `JWT_REFRESH_SECRET` | **yes** | Different from the access secret |
| `CLIENT_URL` | yes | The public origin, for CORS and Socket.IO |
| `UNIVERSITY_EMAIL_DOMAIN` | staging/prod | `thapar.edu` — §4.3 trust layer. **Currently blank; P3-05 turns it on.** |
| `AUTH_RATE_LIMIT_MAX` | optional | Default 300. See the NAT note in `DECISIONS.md`. |
| `TEACH_AWARD`, `LEARN_COST`, `UNIQUE_LEARNER_BONUS`, `UNIQUE_BONUS_CAP`, `SIGNUP_SEED_GRANT` | optional | ADR-003 defaults apply; tunable mid-pilot without a code change |

---

## Health and uptime

`GET /health` returns `200` with `{ status, db, uptimeSeconds }`, and `503` when MongoDB is
unreachable. It is the probe for the container healthcheck, and the endpoint the §6.2 uptime
measurement should poll — a 200 there means login, posting, and session requests can actually work,
which is what that metric is about. Wiring an external monitor to it is P3-04.

---

## Not yet done

- **No host chosen.** Set the two secrets above to finish CD (P1-11 ends here; P3-09 does production).
- **No rollback path.** Images are tagged by commit SHA, so rolling back is redeploying an earlier
  tag — but that is not automated. P3-09.
- **Socket.IO runs single-instance.** Horizontal scaling needs the Redis adapter, since rooms are
  in-process. P3-02 either adds it or documents the limit.
