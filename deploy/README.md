# Savou OCI deployment

This runbook targets one Ubuntu OCI Compute instance, with Caddy handling HTTPS and one systemd-managed Uvicorn worker on loopback. The intended DNS name is `api.example.invalid`. A public endpoint exists only after provisioning and certificate verification.

## OCI and DNS

1. In the authenticated OCI Console confirm home region, account plan, credit balance and expiry, shape availability, and projected charges. In the home region choose an Always Free-labelled Ampere A1 VM with 1 OCPU and 6 GB RAM, or an eligible E2 Micro if available. Use one boot volume within the tenancy's free allocation. Do not accept paid shapes, volumes or add-ons without approval. Keep Document Understanding in Frankfurt.
2. Use a dedicated Savou compartment and a security group. Allow inbound TCP 80/443 for HTTPS and ACME, and SSH only from an administrator IP using an SSH public key. Never open 8000. Keep OCI metadata accessible only from the VM, require IMDSv2 and permit outbound access to OCI APIs and the certificate authority.
3. Create a dynamic group matching only the Compute instance via `instance.id = '<instance OCID>'`. Create a policy at the root that grants only the documented AnalyzeDocument operation in the Savou compartment. Start with `Allow dynamic-group SavouOcr to use ai-service-document-family in compartment Savou where request.operation = 'AnalyzeDocument'`. Verify with a genuine scan after propagation. If the verb has insufficient access, verify Oracle's policy requirements and retain the operation condition and compartment when changing it. Other Document Understanding operations, Object Storage and tenancy-wide service access are unnecessary for inline OCR.
4. Point the API hostname's DNS A record at the instance's public IPv4 address. Issue and renew a public certificate through Caddy. If the domain is unavailable, a stable public IP and a publicly trusted, automatically renewed [Let's Encrypt IP certificate](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability) can serve as an interim endpoint. Caddy's default local certificate for an IP address is unsuitable for public clients. Do not publish a release URL until valid HTTPS and external access are verified.

## Install on the VM

Install Python 3 with venv and Caddy from trusted package sources. Copy the repository's `backend/` and `deploy/` directories from the release commit to `/opt/savou`, owned by root and readable by the service account. Use the following as the administrator.

```sh
sudo useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin savou
sudo python3 -m venv /opt/savou/.venv
sudo /opt/savou/.venv/bin/pip install -r /opt/savou/backend/requirements.txt
sudo install -d -m 0750 /etc/savou
sudo install -m 0600 /opt/savou/deploy/savou.env.example /etc/savou/api.env
sudoedit /etc/savou/api.env
sudo install -m 0644 /opt/savou/deploy/savou-api.service /etc/systemd/system/savou-api.service
sudo install -m 0644 /opt/savou/deploy/Caddyfile /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl daemon-reload
sudo systemctl enable --now savou-api caddy
sudo systemctl reload caddy
```

Set the OCI compartment ID and the exact deployed web origins in `api.env`. Set `SAVOU_API_HOST` in Caddy's service environment if using a different hostname. The service needs no user profile, token or key file. A single ID-bound dynamic group avoids granting permissions to future instances in the compartment. Only the frontend API origin is public.

## Temporary HTTPS without a domain

Use a stable public IPv4 address assigned to the OCI instance and set `SAVOU_API_HOST` to that address in Caddy’s systemd environment. Check the address allocation for charges before choosing it. Use a Caddy release that supports public ACME IP certificates and the `profile` option. Put `default_sni <public-ip>` in the global options block so clients that omit SNI receive the correct certificate. Add this inside the existing site block to select Let’s Encrypt explicitly.

```caddyfile
tls {
    issuer acme {
        dir https://acme-v02.api.letsencrypt.org/directory
        profile shortlived
    }
}
```

Validate the Caddy configuration, confirm that Caddy issued the certificate for the instance’s IP, and run the external health check using that IP with standard certificate verification. Monitor renewal since these certificates are valid for about six days. The app’s API URL becomes `https://<public-ip>`. Update that URL and rebuild clients if the IP changes. A permanent `api.example.invalid` address requires control of the domain and permission to publish its DNS record.

## Acceptance and release

From a machine outside the VM, with local Savou FastAPI stopped, use the actual production URL and a real product-label photograph approved for OCR.

```sh
curl --fail-with-body https://api.example.invalid/health
curl --fail-with-body --max-time 45 -H 'Content-Type: image/jpeg' \
  --data-binary @label.jpg https://api.example.invalid/api/v1/scan
```

Verify the provider request ID and expected kWh and period. Confirm `OCI_AUTH_MODE=instance_principal` on the VM, then restart the VM and check health and a genuine scan again. Build released web and native apps with `EXPO_PUBLIC_SAVOU_API_URL=https://api.example.invalid`. An unconfigured release scanner falls back to manual entry. Use the same label in the released app to confirm the OCR result feeds the CEB estimate and verify a throttled or unavailable scan leaves manual entry usable.

## Release verification and operations

Use your team's HTTPS origin in release builds. Configure runtime limits, certificate renewal
and allowed web origins for your deployment. Check health and verify the value, unit and
category returned from an approved test label. Keep instance IDs, deployment addresses and
credentials in a private operations record.
