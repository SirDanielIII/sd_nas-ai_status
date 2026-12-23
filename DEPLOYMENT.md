# Deployment

## Prerequisites

Build locally with Node.js and npm. The server needs Apache2, PHP 8.3+ with cURL enabled in Apache, and access to LiteLLM's health endpoints.

On Ubuntu, install the [Apache/PHP packages](https://ubuntu.com/server/docs/how-to/web-services/install-php/):

```bash
sudo apt update
sudo apt install apache2 libapache2-mod-php php-cli php-curl
sudo a2enmod alias
php -v
```

## Public and private folders

Place both folders from `dist/` side by side in a directory outside every Apache document root. Replace `/path/to/applications` below with your chosen directory.

```text
applications/
  sd_nas-ai_status/           # Public website: index.html, assets/, api/status.php
  sd_nas-ai_status_private/   # Private: never expose through an Alias
    server/                   # PHP implementation
    .env.example              # Safe configuration template
    .env                      # Your credentials and connection settings
    cache/                    # Runtime files; writable by PHP
```

Apache/PHP must be able to read the deployed files and traverse their parent directories. Only `cache/` needs PHP write access. Serve the public folder, never the common parent.

## Private environment

Run after uploading the private folder. These commands use Ubuntu's `www-data` worker account and create `.env` only if it does not already exist:

```bash
PRIVATE_DIR="/path/to/applications/sd_nas-ai_status_private"
sudo chown root:www-data "$PRIVATE_DIR"
sudo chmod 0750 "$PRIVATE_DIR"
sudo test -e "$PRIVATE_DIR/.env" || sudo install -o root -g www-data -m 0640 "$PRIVATE_DIR/.env.example" "$PRIVATE_DIR/.env"
sudo install -d -o www-data -g www-data -m 0750 "$PRIVATE_DIR/cache"
sudoedit "$PRIVATE_DIR/.env"
```

Set the health and liveness URLs, API key, and desktop/homelab deployment IDs. The IDs must match the deployment identities in LiteLLM's health response. Keep `.env` and `cache/` when replacing build files. Both are excluded from the build.

To display a specific gateway address, set `PUBLIC_GATEWAY_URL=https://example.org/v1/` in the private `.env`. Visitors can see this value in the dashboard and status API. Leave it blank to use the current site origin plus `/v1/`.

For [automatic context lengths](docs/CONFIGURATION.md#automatic-model-names-and-context-lengths), the same key should have read access to `GET /model/info` unless the health response already includes limits. PHP derives this endpoint from the existing `/health` URL.

## Apache mapping

Open the existing virtual host that should serve the dashboard:

```bash
sudoedit /etc/apache2/sites-available/YOUR_SITE.conf
```

Add this [Alias configuration](https://httpd.apache.org/docs/2.4/mod/mod_alias.html#alias) inside its `<VirtualHost>` block, replacing the placeholder directory:

```apache
Define SDNAS_APPS "/path/to/applications"

Alias "/status/" "${SDNAS_APPS}/sd_nas-ai_status/"

<Directory "${SDNAS_APPS}/sd_nas-ai_status">
    Require all granted
    Options -Indexes
    DirectoryIndex index.html
</Directory>

<Directory "${SDNAS_APPS}/sd_nas-ai_status_private">
    Require all denied
</Directory>
```

Apply the configuration after the syntax check passes:

```bash
sudo apache2ctl configtest && sudo systemctl restart apache2
```

The dashboard is served at `/status/`. PHP runs `api/status.php`; it reads `.env` and writes cache files in the private sibling folder.
