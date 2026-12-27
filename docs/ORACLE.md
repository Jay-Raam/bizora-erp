# Keel on Oracle Cloud's free server

Step by step, for somebody who has not done it before. Everything runs on one server in India: the app, PostgreSQL,
Redis and the backups. Lines in grey boxes are typed as they are, except for what stands in CAPITALS.

**Never send a key, a password or the file `keel.env` to anybody, also not in a chat.**

## What is free, and what can go wrong

| Free for good (December 2026)                      | Know this                                                                          |
| -------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 2 processors, 12 GB memory, 200 GB disk            | "Out of capacity" can come up when you make the server. Try again some hours later |
| 20 GB storage for backups, 50,000 requests a month | Oracle may take back a server that is nearly unused for 7 days                     |
| A web address of DuckDNS and its certificate       | For a real client buy a name, or emails land under spam                            |
| 300 emails a day with Brevo                        |                                                                                    |

Oracle halved the free size in June 2026 without telling anybody. So keep one backup somewhere else, as in step 7.

## 1. Accounts

1. **Oracle Cloud:** https://www.oracle.com/cloud/free/. It asks for a phone number and a card. Choose **India West
   (Mumbai)** or **India South (Hyderabad)** as home region. It cannot be changed later.
2. **Brevo:** https://www.brevo.com. Under Senders, confirm the address that emails come from. Under SMTP & API, make an
   SMTP key.
3. **DuckDNS:** https://www.duckdns.org. Choose a name, such as `mycompany-keel`. Your site is then
   `mycompany-keel.duckdns.org`.

## 2. Make the server

1. On your computer, make a key for signing in, in PowerShell:
   ```
   mkdir -Force $HOME\.ssh
   ssh-keygen -t ed25519 -f $HOME\.ssh\keel-server
   ```
2. At Oracle: menu, Compute, Instances, **Create instance**.
   - Image: **Canonical Ubuntu 24.04**, not "Minimal".
   - Shape: Ampere, **VM.Standard.A1.Flex** with **2 OCPUs and 12 GB**. It has to say "Always Free-eligible".
   - Networking: create a new network, with a public IPv4 address.
   - SSH keys: paste what `Get-Content $HOME\.ssh\keel-server.pub` shows.
   - Boot volume: own size, **150 GB**.
3. Write down its public IP address, and put it into DuckDNS as the address of your name.
4. Open the site for visitors: on the page of the instance, open its subnet, then the security list, **Add ingress
   rules**. Source `0.0.0.0/0`, protocol TCP, destination ports `80,443`.

Never turn on `ufw` on this server. Oracle warns that it may not start again. The install script knows that.

## 3. Install

Copy the setup files over and connect, in PowerShell in the folder of the project:

```
scp -i $HOME\.ssh\keel-server -r infra ubuntu@IP-ADDRESS:
ssh -i $HOME\.ssh\keel-server ubuntu@IP-ADDRESS
```

On the server:

```
sudo bash infra/install.sh MYCOMPANY-KEEL.duckdns.org
sudo /opt/keel/bin/keel-certificate YOU@EXAMPLE.COM
sudo /opt/keel/bin/keel-mail-setup
```

The first one takes some minutes and makes every login by itself: `DATABASE_URL`, `DATABASE_AUTH_URL`, `REDIS_URL` and
`ENCRYPTION_KEY`. The last one asks for the login and the SMTP key of Brevo, and for the email of the owner. **Only that
email, and people who get an invite, can make an account.**

Now keep two secrets outside this server, in a password manager. Without them no backup can be read:

```
sudo grep ENCRYPTION_KEY /etc/keel/keel.env
sudo grep repo1-cipher-pass /etc/pgbackrest/pgbackrest.conf
```

## 4. Let GitHub send the app

On your computer, make two keys. Do not give them a password, because GitHub uses them alone:

```
ssh-keygen -t ed25519 -N '""' -C "keel releases" -f $HOME\.ssh\keel-signing
ssh-keygen -t ed25519 -N '""' -C "github" -f $HOME\.ssh\keel-sending
```

On the server, tell it whom to trust. Paste the line of each `.pub` file:

```
echo "release LINE-OF-keel-signing.pub" | sudo tee /etc/keel/allowed_signers
sudo install -d -m 700 -o deploy -g deploy /var/lib/keel-deploy/.ssh
echo 'restrict,command="/opt/keel/bin/keel-receive" LINE-OF-keel-sending.pub' | sudo tee /var/lib/keel-deploy/.ssh/authorized_keys
sudo chown deploy:deploy /var/lib/keel-deploy/.ssh/authorized_keys
```

In the GitHub repository, under Settings, Secrets and variables, Actions:

| Kind     | Name                 | Value                                                     |
| -------- | -------------------- | --------------------------------------------------------- |
| Secret   | `SIGNING_KEY`        | all of the file `keel-signing`, the one without `.pub`    |
| Secret   | `DEPLOY_SSH_KEY`     | all of the file `keel-sending`                            |
| Variable | `DEPLOY_HOST`        | the IP address                                            |
| Variable | `DEPLOY_KNOWN_HOSTS` | what `ssh-keyscan IP-ADDRESS` shows, run on your computer |
| Variable | `SITE`               | `MYCOMPANY-KEEL.duckdns.org`                              |

## 5. Put in a version

On GitHub: Actions, Release, **Run workflow**, version `1.0.0`. After some minutes the site answers. Each later version
goes the same way, and people can go on working meanwhile.

To go back to the version before, on the server: `sudo /opt/keel/bin/keel-rollback`

## 6. First sign-in

Open the site, choose **Create an account**, and use the email of the owner. Then make the company and invite the
others. **Turn on the authenticator app for the owner first**, on the page Security.

## 7. Backups outside the server

Each night the server makes an encrypted backup on its own disk. That does not help when the server is lost, so add two
more places. `sudo /opt/keel/bin/keel-backup-setup` asks for them, one at a time.

**First, in India, at Oracle:** menu, Storage, Buckets, create a private one named `keel-backup`. Then your profile,
Customer secret keys, generate one. The answers are:

- Endpoint: `NAMESPACE.compat.objectstorage.ap-mumbai-1.oci.customer-oci.com`. The namespace stands on the page of the
  bucket. For Hyderabad write `ap-hyderabad-1`.
- Region: `ap-mumbai-1`. Bucket: `keel-backup`. The two keys: as shown when you made them.

**Second, away from Oracle:** any storage that speaks S3, for example Backblaze B2 or Cloudflare R2. The restore test on
Sunday uses the last place you added.

Look whether it works: `sudo -u postgres pgbackrest info`

## 8. Look after it

- The owner gets an email each night with the result of the check of all books, and at once when something fails.
- Let a free service such as UptimeRobot ask `https://YOUR-SITE/api/health` every five minutes. It notices when the
  whole server is gone.
- [RELEASE.md](RELEASE.md) says what to do when the server is lost, and what is still open before the first real company.
