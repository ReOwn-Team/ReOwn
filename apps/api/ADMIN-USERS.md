# Admin user management API

Both endpoints require a valid Bearer access token backed by an active session and an active user with role `admin`. Responses use `Cache-Control: no-store`. They return 401 for invalid/missing authentication, 403 for non-admins, 400 for invalid parameters and 500 if the database or audit write fails. Personal data is not returned if the audit write fails.

## GET /api/v1/admin/users

Query parameters:

- `limit`: optional decimal integer, 1–100, default 25.
- `cursor`: optional UUID returned as `nextCursor` by the preceding page.
- `search`: optional trimmed nonempty string, at most 100 characters. Case-insensitive literal substring match against `displayName`, `email` or `phone`; PostgreSQL collation affects case handling. `%`, `_` and `\` are literal. Do not log query strings at proxies or in application telemetry: search terms can be personal information.

Response 200:

```json
{
    "items": [
        {
            "id": "uuid",
            "displayName": "string",
            "email": "string",
            "phone": "string",
            "emailVerified": 1,
            "phoneVerified": 0,
            "kycStatus": 0,
            "role": "user",
            "status": "active"
        }
    ],
    "nextCursor": "uuid or null"
}
```

Verification and KYC flags are integers as stored; role and status are strings as stored. Results are ordered by ascending UUID, not creation time. Repeat the same search when using a cursor. Pagination is not a snapshot; concurrent edits may change results. No total count is returned.

## GET /api/v1/admin/users/{id}

`id` must be a UUID. A missing user returns 404. The 200 response contains the same user fields as a list item plus:

```json
{
    "kycHistory": [
        {
            "id": "uuid",
            "status": "string",
            "createdAt": "ISO 8601 date-time",
            "reviewedAt": "ISO 8601 date-time or null",
            "purgedAt": "ISO 8601 date-time or null"
        }
    ],
    "kycHistoryTruncated": false
}
```

History is limited to the 50 most recent existing submission rows, ordered by creation time then UUID descending. `kycHistoryTruncated` indicates additional existing rows; there is currently no endpoint to retrieve those additional rows. Deleted records cannot be recovered. This endpoint neither decrypts KYC data nor changes retention; it excludes reasons, scores, assets, hashes, secrets and credentials.

## Auditing and limitations

Successful list requests write `admin.users.list` with actor ID, result count and whether a search was supplied, plus an `admin.user.list_view` event per fetched user, including the one lookahead row used to detect another page. Detail requests write `admin.user.detail_view` against the target user. Search terms and personal field values are not placed in audit metadata. Missing users and requests rejected before access are not logged by these events. Audit records inherit the existing `audit_logs` retention policy; operators must establish an appropriate policy and protect the logs.

No activate or suspend endpoint is provided. Only `active` has established authorization semantics; status is otherwise an unrestricted database string. Login/session creation and refresh rotation are not serialized with an account-wide status change and revocation, so a session created concurrently with suspension could survive and become usable after reactivation. A safe future implementation needs defined status transitions, account-level serialization across every issuance/rotation path, atomic revocation and audit, and protection against self/admin lockout, validated under concurrency. No recovery or KYC retention extension is performed.

Changes to these read endpoints expose contact information where the previous admin list/detail returned only ID, role and status; consumers should handle the response as sensitive. OpenAPI artifacts are generated with `npm run openapi:generate` and verified with `npm run openapi:check` in `apps/api`.
