#!/usr/bin/env bash
# Builds the Gear web app and uploads it, and the box server, over SFTP into their folders next to the checklist
# folder (both read the database settings from ../checklist/config.php). One connection for everything.
# Usage: SFTP_TARGET=user@host SFTP_KEY=~/.ssh/key SFTP_DIR=public_html/gear ./gear/deploy.sh
set -euo pipefail
: "${SFTP_TARGET:?set SFTP_TARGET, e.g. user@host}" "${SFTP_DIR:=public_html/gear}" "${BOXES_DIR:=public_html/boxes}"
cd "$(dirname "$0")" && node web/build.mjs
{
  # The box server (used by the phone app and the web app) goes in its own folder beside it.
  echo "-mkdir $BOXES_DIR"
  for f in .htaccess api.php index.html; do echo "put ../boxes/server/$f $BOXES_DIR/$f"; done
  echo "-mkdir $SFTP_DIR"
  echo "-mkdir $SFTP_DIR/fonts"
  echo "put server/.htaccess $SFTP_DIR/.htaccess"
  echo "put server/api.php $SFTP_DIR/api.php"
  for f in style.css app.js icon.svg; do echo "put web/dist/$f $SFTP_DIR/$f"; done
  echo "put web/dist/fonts/RobotoFlex-latin.woff2 $SFTP_DIR/fonts/RobotoFlex-latin.woff2"
  echo "put web/dist/index.html $SFTP_DIR/index.html"
} | sftp ${SFTP_KEY:+-i "$SFTP_KEY" -o IdentitiesOnly=yes} -o ConnectTimeout=30 -b - "$SFTP_TARGET"
