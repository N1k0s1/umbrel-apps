# Umbrel apps

A small community app store for umbrelOS with two apps.

**[Life Store](life-store/README.md)** collects your digital life into one private Postgres database that an assistant can search.

**Drive Backup** copies an encrypted Umbrel Backups folder to Google Drive once a night, using rclone.

Setup after installing:

1. In the app's settings on umbrelOS, mount the backup folder at `/source` as read-only.
2. Put an `rclone.conf` with a remote called `gdrive` in the app's `data` folder.
3. Optional: put `HEALTHCHECK_URL=https://...` in `data/settings.env` to be told when a run fails.

The job refuses to touch Drive if the source folder is missing or has lost more than half its files.
