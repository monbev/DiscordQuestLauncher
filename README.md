# DiscordQuestLauncher

Accept quests, run them with one click, and get notified when new ones arrive. A BetterDiscord plugin with an English interface.

[![Download plugin](https://img.shields.io/badge/Download-DiscordQuestLauncher.plugin.js-5865F2?style=for-the-badge&logo=github&logoColor=white)](https://github.com/monbev/DiscordQuestLauncher/releases/latest/download/DiscordQuestLauncher.plugin.js)

[Latest release](https://github.com/monbev/DiscordQuestLauncher/releases/latest) · [Report a bug](https://github.com/monbev/DiscordQuestLauncher/issues)

## Install

1. Download the plugin using the button above.
2. In Discord, go to **Settings → BetterDiscord → Plugins → Open Plugins Folder**.
3. Drop the downloaded `.plugin.js` file into the folder and enable it.

Requires BetterDiscord and the official Discord desktop client. No extra libraries needed.

## Use

1. Open **Quests** and select **Pick & accept**. Choose a reward and quest type to preview the matching quests.
2. Select **Accept N**. After Discord confirms acceptance, select **Start N** to run the quests accepted in that batch.
3. Follow progress in **In progress**. Open **Rewards** and claim each reward on its quest card.

- **Filters:** All / New / In progress / Rewards.
- **Parallel execution:** one video and one game/activity quest at a time.
- **Progress:** quest names, live bars and approximate time remaining.
- **Notifications:** sound, snooze, and a click to open Quests — including Windows notifications.

Notification timing and sound can be adjusted in the plugin settings. New quests are checked every **3 minutes** by default.

## Good to know

- Xbox-only and PlayStation-only quests stay visible in Discord. The launcher skips them in New, bulk acceptance, Auto and new quest alerts. Previously accepted quests stay accepted. Quests with a supported PC option remain eligible.

- **All** shows every quest. **In progress** can also start quests you've already accepted.
- Platform selection and other manual dialogs still need your input. Stream quests need you to share a window with someone in the voice channel.
- Don't run another quest automation plugin or script at the same time.
- If claiming a reward fails, try your browser or phone.
- Discord updates can break compatibility. This is an unofficial plugin.

Starting with 2.3.0, the plugin checks the main branch at startup and every four hours. It automatically installs newer versions after active batches finish and saves a .backup copy. Older versions require one last manual update to enable this behavior.

## Credits

Based on [Suraj64x/discordquest](https://github.com/Suraj64x/discordquest), with BetterDiscord integration by monbev. Licensed under [GPL-3.0](LICENSE).
