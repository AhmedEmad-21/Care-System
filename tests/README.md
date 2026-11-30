# Backend tests (nursing v2)

End-to-end API tests that start the real server (`src/app.js`) on port 4100 against a throwaway in-memory MongoDB (`mongodb-memory-server`). They use only synthetic users and fake secrets, never touch production data, Firebase or real nurses, and send no real notifications.

Run (Node 18+):

    npm install
    npm test                       # both suites
    node tests/pricing.test.js     # one suite
- `governorates.test.js`: عزل المحافظات (39 فحص): القائمة، الفتح والقفل، التوزيع داخل المحافظة، منع العنوان المختلف، التوافق مع المريض القديم.

First run downloads a MongoDB binary (needs internet once). Port 4100 must be free.

- `nursing-flow.test.js` (58 checks): now/near assignment, another-day, discounts, packages, accept/decline/reassign and the 5 minute window, working hours, nurse hiding, settlement ledger.
- `pricing.test.js` (79 checks): fixed visit fee (30 EGP default) plus service/package price, locked quote token, nurse km bonus split (5 EGP/km beyond 5 km, 90/10), settings.
- `governorates.test.js`: عزل المحافظات (39 فحص): القائمة، الفتح والقفل، التوزيع داخل المحافظة، منع العنوان المختلف، التوافق مع المريض القديم.

Expected: every check PASS and `FAIL 0`. A failing check exits non-zero. When the approved pricing rules change, update the expected numbers deliberately, do not weaken assertions.
