# From this folder to a running server

**For Oracle Cloud's free server, follow [ORACLE.md](ORACLE.md) instead.** This page is for any other Ubuntu server, and says
what happens behind the steps.

Three parts: prepare a server once, prepare GitHub once, and then release as often as you like.

## What you need

- A server with **Ubuntu 24.04**, 4 processors, 8 GB of memory and an SSD, in a data centre in India. A second, smaller
  one for trying new versions, when you can.
- A name such as `erp.example.com` that points to the server.
- A mail service with SMTP.
- S3 storage **with another provider or another account** for the second copy of the backups.

Staging must never hold real data. Use made-up companies there.

## 1. Prepare a server

Copy the folder `infra` to the server and run:

```
sudo bash infra/install.sh erp.example.com
```

It installs PostgreSQL 18, Redis, Nginx, Node.js 24 and pgBackRest, makes the logins with random passwords, sets the
firewall and turns on updates and backups. It can be run again, and keeps passwords that exist. Then by hand:

1. **Certificate:** `sudo /opt/keel/bin/keel-certificate you@example.com`. The name has to point to the server already.
2. **Mail:** `sudo /opt/keel/bin/keel-mail-setup` asks for the mail service and the owner, and sends a test.
3. **Backups outside:** `sudo /opt/keel/bin/keel-backup-setup`, once for each place. Turn on Object Lock at the storage, so
   that a burglar on the server cannot delete them.
4. **Keys.** Keep `ENCRYPTION_KEY`, `/etc/keel/owner.env` and `repo1-cipher-pass` in a password manager, outside this
   server. **Without them a backup is worthless.** Do not keep them in the same place as the backups.
5. **SSH.** Allow keys only: set `PasswordAuthentication no` and `PermitRootLogin no` in `/etc/ssh/sshd_config`. Try a
   second connection before you close the first one.

## 2. Prepare GitHub

1. Put the project into a private repository. In its settings, protect `main`: changes only by pull request, and
   all checks have to pass. For private repositories GitHub offers that only in paid plans.
2. Make the key that signs releases, on your own computer:
   ```
   ssh-keygen -t ed25519 -N "" -C "keel releases" -f keel-signing
   ```
   On each server write `release ` and then the line of `keel-signing.pub` into `/etc/keel/allowed_signers`.
3. Make one more key for each server, to send releases. Put the public half into
   `/var/lib/keel-deploy/.ssh/authorized_keys` as one line. This login can then do nothing else:
   ```
   restrict,command="/opt/keel/bin/keel-receive" ssh-ed25519 AAAA... github
   ```
4. Under Settings, Secrets and variables, Actions:

   | Secrets                         | Variables                                                                                                           |
   | ------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
   | `SIGNING_KEY`, `DEPLOY_SSH_KEY` | `DEPLOY_HOST`, `DEPLOY_KNOWN_HOSTS`, `SITE`. For a server with Intel or AMD also `SERVER_COMPUTER` = `ubuntu-24.04` |

   `DEPLOY_KNOWN_HOSTS` is what `ssh-keyscan <host>` prints. Compare it with the server. Everybody who may write to the
   repository can use these secrets, so keep that group small.

## 3. Release

On GitHub: Actions, Release, **Run workflow**, and give the new version. That builds one package from `main`, only when
all checks passed, signs it, sends it to the server and looks whether the site works. The two copies of the app restart
one after the other, so people can go on working. When the new version does not start, the server goes back by itself.

**Go back** to the version before: `sudo /opt/keel/bin/keel-rollback`. The database stays as it is, so this rule matters:
**a new version may only add to the database.** To take a column away, first release a version that no longer uses it,
and remove it in the next one.

**By hand**, without GitHub: `pnpm run package 1.0.0` on Linux with the same kind of processor, sign `dist/keel.tar.gz` with
`ssh-keygen -Y sign -f keel-signing -n keel-release dist/keel.tar.gz`, copy both files to the server and run
`sudo /opt/keel/bin/keel-deploy keel.tar.gz`. A package made on Windows or a Mac does not run on the server, because it
holds programs for that system.

## Backups

| What                                                                                          | When                                    |
| --------------------------------------------------------------------------------------------- | --------------------------------------- |
| Every change                                                                                  | at once, five minutes later at the most |
| What changed since the full backup                                                            | every night                             |
| Everything                                                                                    | Sunday night                            |
| **Restore test:** restores the newest backup, starts it and checks the books of every company | Sunday, 4:00                            |
| Check the books of every company and mail the result, with a seal of each history             | every night, 3:00                       |
| Look at both copies of the app, the disk, the backups and waiting emails                      | every five minutes                      |

When one of them fails, `ALERT_EMAIL` gets an email. That does not help when the whole server is gone, so also let a
service outside ask `https://erp.example.com/api/health` every minute.

**Keep the nightly emails.** Each holds a line `seal company:1234:abc...` for the history of a company. When somebody
doubts the history later, give an old seal to the checker: `node check-data.cjs company:1234:abc...`. It says whether
that entry is still there and unchanged, and with it everything before.

**Look yourself:** `sudo -u postgres pgbackrest info` and `systemctl list-timers 'keel-*'`.

### When the server is lost

1. Prepare a new server as above, with the same name.
2. Put back the kept `/etc/keel/keel.env`, `/etc/keel/owner.env` and `/etc/pgbackrest/pgbackrest.conf`.
3. Restore and start:
   ```
   sudo systemctl stop keel-web@3001 keel-web@3002 keel-jobs postgresql@18-main
   sudo -u postgres pgbackrest --stanza=keel --repo=2 --delta restore
   sudo systemctl start postgresql@18-main
   ```
4. Install the last version with `keel-deploy`.
5. Check the books: `sudo sh -c 'set -a; . /etc/keel/owner.env; node /opt/keel/current/check-data.cjs'`

To go back to a moment, for example before a mistake, add
`--type=time --target="2026-12-25 14:30:00+05:30" --target-action=promote` to the restore. Everything entered after that
moment is gone. Before each new version the server also sets a mark named `before_1.0.0`, for `--type=name`.

## Speed

`pnpm build` and then `pnpm load 20 40` lets 20 people click for 40 seconds in a company with 100,000 invoices, and
compares with the targets. Measured on 25 December 2026 on a laptop with 8 processors, which ran the app, the database
and the clicking people at once:

|                                    | Target for 95 of 100 | Measured      |
| ---------------------------------- | -------------------- | ------------- |
| Lists, search and single records   | 150 ms               | 62 to 131 ms  |
| Issue an invoice, record a receipt | 300 ms               | 137 to 182 ms |
| Reports for a month or a year      | 1,000 ms             | 221 to 737 ms |

54 steps each second. Real people click far less often.

## Before the first real company

- [ ] The workflow `Server` has passed on GitHub. It tries everything in `infra` on a real Ubuntu.
- [ ] A restore from the **second** place has been done by hand once, with the times written down.
- [ ] An independent penetration test, with `docs/SECURITY.md` as the start.
- [ ] A payroll expert has checked every rate, and an accountant a GST return. See "Known limits" in `ARCHITECTURE.md`.
- [ ] A lawyer has looked at the handling of employee data under the Digital Personal Data Protection Act.
- [ ] Protection against floods of requests at the provider, or a service such as Cloudflare in front. Then Nginx has to
      take the visitor's address from that service (`set_real_ip_from`).
