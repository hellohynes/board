# Phone access through Cloudflare

The board stays on this machine; Cloudflare Tunnel gives it an https address, and Cloudflare Access keeps strangers out. Nothing is opened on the router.

## What is needed

- A domain whose DNS is on Cloudflare (the example: `friendswithmanagers.com`, registered at IONOS).
- A free Cloudflare account.
- `cloudflared` (already installed here, `/opt/homebrew/bin/cloudflared`).
- The board running locally on 4177.

## 1. Move the domain's DNS to Cloudflare

This moves the whole zone, not one record, so copy every existing record first.

1. In IONOS, list the current DNS records (A, CNAME, MX, TXT). MX records are email: a missing one stops mail.
2. Add the site in the Cloudflare dashboard. It shows two nameservers.
3. Create the same records in Cloudflare.
4. At IONOS, change the domain's nameservers to Cloudflare's two.
5. Wait until Cloudflare marks the zone active (minutes to a day).

## 2. The certificate

Cloudflare's Universal SSL covers `friendswithmanagers.com` and `*.friendswithmanagers.com`, so `app.friendswithmanagers.com` is covered automatically. There is nothing to buy or renew; keep the SSL mode on Full (strict).

## 3. The tunnel

```sh
cloudflared tunnel login          # opens the browser: pick friendswithmanagers.com
cloudflared tunnel create board
cloudflared tunnel route dns board app.friendswithmanagers.com
```

`~/.cloudflared/config.yml`:

```yaml
tunnel: board
credentials-file: /Users/hynes/.cloudflared/<the tunnel uuid>.json
ingress:
  - hostname: app.friendswithmanagers.com
    service: http://127.0.0.1:4177
  - service: http_status:404
```

Run it with `cloudflared tunnel run board`, or install it as a service so it survives reboots.

## 4. The board

Start the board server with the public address, so its Host and Origin check accepts the tunneled page:

```sh
BOARD_PUBLIC_URL=https://app.friendswithmanagers.com node server.mjs
```

`/mcp` stays for local agents; do not expose it unless you mean to.

## 5. Access (authentication)

In the Cloudflare Zero Trust dashboard:

1. Access → Applications → Add an application → Self-hosted.
2. Domain: `app.friendswithmanagers.com`.
3. Policy: Allow, emails: your address (or your Google login).
4. Session duration: 24 hours, for example.

Now the tunnel asks for that login first. Without Access, anyone with the URL could read the board and send as you.

## 6. The phone

Open `https://app.friendswithmanagers.com` on the phone, sign in with the emailed code, and the board is there. On a narrow screen the columns stack into one list.

## Cost

Tunnel, Access (up to 50 users) and Universal SSL are free. Workers, D1, R2 and Workers AI only matter if we later add a read-only mirror for when the laptop is off.

## Caveats

- While the laptop is asleep or off, the page is down: the tunnel runs locally.
- Anyone past Access acts as you. Keep the policy to your own address.
- If you would rather not have a public address at all, a private network (Tailscale, or Cloudflare WARP) reaches the same board with no public hostname.
