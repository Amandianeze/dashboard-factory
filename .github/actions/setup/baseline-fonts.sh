#!/usr/bin/env bash
# Give a CI runner exactly the fonts of the Playwright image the baselines are rendered in, plus
# Inter. One extra font can change which font draws a symbol Inter lacks, so the runner's own fonts
# go first. Destructive, so GitHub Actions only.
#   baseline-fonts.sh download   install the packages, then copy the result to $store
#   baseline-fonts.sh use        make $store this machine's fonts
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "GitHub Actions only: this deletes the machine's fonts." >&2; exit 1; }
store=$HOME/.cache/baseline-fonts

case "$1" in
  download)
    export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
    apt=(-qq -o Dir::Etc::sourcelist=/etc/apt/sources.list.d/ubuntu.sources -o Dir::Etc::sourceparts=-
      -o Acquire::Languages=none)
    sudo rm -rf /usr/share/fonts /usr/local/share/fonts
    sudo apt-get "${apt[@]}" update
    sudo -E apt-get "${apt[@]}" install -y --reinstall --no-install-recommends \
      fonts-freefont-ttf fonts-inter fonts-ipafont-gothic fonts-liberation fonts-noto-color-emoji \
      fonts-tlwg-loma-otf fonts-unifont fonts-wqy-zenhei xfonts-cyrillic xfonts-scalable
    mkdir -p "$store"
    cp -rL /usr/share/fonts "$store/files" # -L: some entries link to /etc or /usr/share
    cp -rL /etc/fonts "$store/config"
    ;;
  use)
    sudo rm -rf /usr/share/fonts /usr/local/share/fonts /etc/fonts
    sudo cp -r "$store/files" /usr/share/fonts
    sudo cp -r "$store/config" /etc/fonts
    fc-cache -f
    test "$(fc-match -f '%{family[0]}' 'Inter:weight=semibold')" = Inter
    ;;
esac
