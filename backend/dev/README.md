# Local DDI preview only

These scripts never load an `.env` file or fall back to the application's database URI. Set `DDI_LOCAL_MONGODB_URI` to an already populated loopback development database ending in `_dev` or `_test`, and supply `JWT_SECRET` through the process environment. Production mode, remote hosts and URI query options are rejected.

Run `node dev/ddiToken.js` from `backend/` to create/update the dedicated local account `member3-ddi-local@example.invalid` and print a one-hour token to stdout. This is an intentional local fixture write; it changes no reference medicines or interactions. Optional `DDI_DEV_PASSWORD` sets a password for signing in through Member 1's existing login page; otherwise a random password is used. Reissuing the token increments the fixture's token version and invalidates earlier tokens. Do not save tokens, passwords or JWT secrets to tracked files.

Run `node dev/ddiServer.js` with the same environment. It listens only on `127.0.0.1`, port 5001 by default (`DDI_DEV_PORT` can override it). The isolated app mounts the DDI router and error adapter. It reuses Member 1's login, protected profile read and protected patient-list read for the existing frontend contexts. It does not import or modify `server.js` and does not add registration, dashboard or patient-write endpoints.

The frontend preview proxy targets this local harness. This harness is not a deployment entry point. Normal application mounts remain Member 1's responsibility. Shut down with Ctrl+C.
