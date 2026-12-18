# Security Spec — Solo Sword Trainer Cloud Save

## Data Invariants
1. Only an authenticated user with a verified email (`request.auth.token.email_verified == true`) may access their own save document at `/users/{uid}/saves/progress`.
2. `saveId` MUST equal `'progress'`, and `{userId}` MUST equal `request.auth.uid` and satisfy `isValidId(userId)`.
3. No `list` queries are allowed on `/users/{userId}/saves`; only single-document `get`, `create`, `update`, and `delete` by the exact owner.
4. `ownerId` and `createdAt` are immutable after creation; `createdAt == request.time` on create and `updatedAt == request.time` on create/update.
5. Every incoming write passes `isValidProgressSave(incoming())` enforcing exact allowlisted keys, numeric bounds, regex patterns, enums (`duelSens`, `videoCamView`), `safety` array length == 5 with boolean elements, and bounded map sizes (`reps <= 30`, `goalBonusClaimed <= 30`, `guardsVisited <= 16`).
6. No shadow/ghost fields (`isAdmin`, `role`, `isVerified`, etc.) are allowed anywhere in the document.

## Dirty Dozen Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated read/write**: `request.auth == null` attempting `get`/`create` on `/users/u1/saves/progress`.
2. **Cross-user read**: Signed-in `u2` attempting `get` on `/users/u1/saves/progress`.
3. **Unverified email write**: Signed-in `u1` with `email_verified: false` attempting `create`.
4. **Owner spoofing**: `u1` creating `/users/u1/saves/progress` with `ownerId: "u2"`.
5. **Immutable owner hijack**: `u1` updating `ownerId` from `"u1"` to `"u2"`.
6. **Shadow field injection**: `u1` adding extra field `isAdmin: true` on `create` or `update`.
7. **Invalid `saveId` path poisoning**: `u1` writing `/users/u1/saves/progress-extra-123` or 1KB junk ID.
8. **Negative or massive XP poisoning**: `u1` setting `xp: -50` or `xp: 999999999`.
9. **Array poisoning on `safety`**: `u1` sending `safety: [true, true]` (wrong size) or `safety: ["bad", true, false, false, false]`.
10. **Map bloat Denial-of-Wallet**: `u1` sending `reps` with 50 keys (> 30 limit).
11. **Fake client timestamp**: `u1` sending `updatedAt: 123456789` instead of `request.time`.
12. **Collection listing scrape**: `u2` or `u1` running `list` on `/users/u1/saves`.
