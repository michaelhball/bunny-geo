# A private Geo website on Google Compute Engine

Use one VM for one learner. Caddy terminates HTTPS on the VM and forwards requests to OAuth2 Proxy. The proxy admits one verified Google email and forwards study traffic to Node. SQLite and its WAL live on the VM's persistent disk. Only local owner tools can change geography content or restore backups.

## 1. Choose the project and VM

Use a personal billing account and set a budget alert in Billing. Open Cloud Shell **in the intended personal project**. The example uses South Carolina for the US free tier. Substitute your own project ID. These commands create billable resources. Enable billing and the Compute Engine and IAP APIs first.

```sh
PROJECT=your-personal-project-id
REGION=us-east1
ZONE=us-east1-b
gcloud projects describe "$PROJECT" --format='value(projectId,name)'
gcloud compute networks create geo-net --subnet-mode=auto --project="$PROJECT"
gcloud compute firewall-rules create geo-web --network=geo-net --allow=tcp:80,tcp:443 --source-ranges=0.0.0.0/0 --target-tags=geo-web --project="$PROJECT"
gcloud compute firewall-rules create geo-admin --network=geo-net --allow=tcp:22 --source-ranges=35.235.240.0/20 --target-tags=geo-web --project="$PROJECT"
gcloud compute addresses create geo-ip --region="$REGION" --project="$PROJECT"
gcloud compute instances create bunny-geo --zone="$ZONE" --project="$PROJECT" \
  --machine-type=e2-micro --network=geo-net --tags=geo-web --address=geo-ip \
  --image-family=debian-12 --image-project=debian-cloud \
  --boot-disk-type=pd-standard --boot-disk-size=30GB --no-boot-disk-auto-delete \
  --no-service-account --no-scopes
gcloud compute addresses describe geo-ip --region="$REGION" --project="$PROJECT" --format='value(address)'
```

Create an A record for **geo.mhsb.me** pointing to the printed IPv4 address. Leave the apex and www records serving the personal website. Configure a daily snapshot schedule with a retention window on the boot disk in Compute Engine → Disks. Budget separately for snapshots, traffic, and IPv4. Attach only SSH-through-IAP access to the admin account. [IAP TCP forwarding setup](https://cloud.google.com/iap/docs/using-tcp-forwarding)

## 2. Create the private Google login

In Google Auth Platform in the personal project, configure the consent screen for Bunny Geo. For a personal Google account, choose External and add your own email under Test users. Create a **Web application** OAuth client with this exact authorized redirect URI:

```text
https://geo.mhsb.me/oauth2/callback
```

Store the client secret in your password manager. The server also checks an exact email allowlist independently of the consent screen. [OAuth2 Proxy Google provider](https://oauth2-proxy.github.io/oauth2-proxy/configuration/providers/google/)

## 3. Install and start the service

Connect from your computer with `gcloud compute ssh bunny-geo --tunnel-through-iap --zone="$ZONE" --project="$PROJECT"`. On the VM install Git, Docker Engine with the Compose plugin, and Caddy from their package repositories. Enable Docker on boot. [Docker on Debian](https://docs.docker.com/engine/install/debian/) · [Caddy on Debian](https://caddyserver.com/docs/install#debian-ubuntu-raspbian)

```sh
git clone https://github.com/michaelhball/bunny-geo.git
cd bunny-geo
sudo install -d -m 0700 /etc/bunny-geo
sudo install -m 0600 /dev/null /etc/bunny-geo/oauth.env
sudoedit /etc/bunny-geo/oauth.env
```

Enter the following three lines with your values. Generate the cookie secret with `python3 -c 'import secrets; print(secrets.token_urlsafe(32))'`. Store this file only on the VM. Initialize these files once, then use `sudoedit` for further changes.

```text
OAUTH2_PROXY_CLIENT_ID=your-client-id
OAUTH2_PROXY_CLIENT_SECRET=your-client-secret
OAUTH2_PROXY_COOKIE_SECRET=your-base64-cookie-secret
```

Create `/etc/bunny-geo/allowed-emails` with `sudoedit` and put your single Google email on its own line. Set its mode to 0644 so the unprivileged proxy container can read the bind-mounted file. Its parent directory on the host stays 0700.

On your **development computer**, build the image from the same Git commit for the VM's CPU. Building off the VM saves RAM. Transfer the image over the SSH tunnel. Set PROJECT, REGION and ZONE on this computer as well.

```sh
docker buildx build --platform linux/amd64 -t bunny-geo:private --output type=docker,dest=/tmp/bunny-geo-image.tar .
gcloud compute scp /tmp/bunny-geo-image.tar bunny-geo:~/bunny-geo-image.tar --tunnel-through-iap --zone="$ZONE" --project="$PROJECT"
```

On the **VM**, from the `bunny-geo` checkout:

```sh
sudo chmod 0644 /etc/bunny-geo/allowed-emails
sudo docker load -i ~/bunny-geo-image.tar
sudo docker compose -f compose.yaml -f compose.private.yaml up -d --no-build --wait
sudo install -D -m 0644 deploy/gce/Caddyfile /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
```

This Caddyfile is for a dedicated Geo VM. DNS must resolve to the VM and ports 80 and 443 must be reachable for automatic certificates. App and proxy ports 4387 and 4180 bind only to loopback. The public Android signing-association file is optional. [Android setup](../../mobile/README.md)

## 4. Verify access and bring your history across

1. From a signed-out browser visit `https://geo.mhsb.me/` and `https://geo.mhsb.me/api/stats`. Both must require login. A different Google account must be denied. With your allowlisted account, open Browse, Study and Settings. Even after login, `/api/backup` should return HTTP 403.
2. Before transferring real progress, exercise one review in the fresh collection, reload the page, and verify that the review persisted.
3. Stop studying on the old instance during cutover. On your computer export a private JSON backup with the owner CLI. Stream it over SSH to the owner CLI on the VM. The restore replaces the test collection, so use this command only for your intended initial import.

```sh
mkdir -p backups
(umask 077 && node scripts/geo.mjs GET /api/backup > backups/transfer.json)
gcloud compute ssh bunny-geo --tunnel-through-iap --zone="$ZONE" --project="$PROJECT" \
  --command='cd bunny-geo && sudo docker compose -f compose.yaml -f compose.private.yaml exec -T geo node scripts/geo.mjs POST /api/restore @-' < backups/transfer.json
```

Keep the export outside Git. Compare review counts, settings, and a familiar card's history on the two instances before resuming. Use the hosted site as the source of progress from then on. Rehearse a restore into a disposable instance from an off-host backup. Monitor remaining disk space as daily local snapshots accumulate.

## 5. Link from the personal site

In the personal site's repository, add a fixed redirect for GET `/geo` and `/geo/` to `https://geo.mhsb.me/`. A 302 is convenient during rollout. The public site and Geo can deploy independently. Cloud Run domain mappings route whole hosts. Keeping the address bar on `mhsb.me/geo/…` would require a routing proxy or URL map, plus base-path support for Geo's links, assets, API and OAuth callback. [Google custom-domain routing](https://cloud.google.com/run/docs/mapping-custom-domains)

To roll back during setup, continue using the local app. After real hosted reviews, export the hosted collection before switching back. Stopping the VM still leaves disk, snapshots and reserved address charges.
