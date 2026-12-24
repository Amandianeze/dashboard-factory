#!/usr/bin/env bash
# Give a CI runner exactly the fonts of the Playwright image the baselines are rendered in, plus
# Inter: remove the runner's own fonts, then install only these packages. One extra font can change
# which font draws a symbol Inter lacks. Destructive, so CI only.
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "GitHub Actions only: this deletes the machine's fonts." >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
apt=(-qq -o Dir::Etc::sourcelist=/etc/apt/sources.list.d/ubuntu.sources -o Dir::Etc::sourceparts=-
  -o Acquire::Languages=none)
sudo rm -rf /usr/share/fonts /usr/local/share/fonts
sudo apt-get "${apt[@]}" update
sudo -E apt-get "${apt[@]}" install -y --reinstall --no-install-recommends \
  fonts-freefont-ttf fonts-inter fonts-ipafont-gothic fonts-liberation fonts-noto-color-emoji \
  fonts-tlwg-loma-otf fonts-unifont fonts-wqy-zenhei xfonts-cyrillic xfonts-scalable
fc-cache -f
test "$(fc-match -f '%{family[0]}' 'Inter:weight=semibold')" = Inter
