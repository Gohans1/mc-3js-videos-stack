#!/usr/bin/env bash
# Makes the .ogg files of fixture/vault/mc-sound from the fixture film's own sounds: nothing in them is from the game or a
# mod, only the names and folders are. Files that exist stay. usage: fixture/make-mc-sounds.sh
set -eu
cd "$(dirname "$0")"; out=vault/mc-sound; sfx=film/sound/sfx
make() { # target, source, filter
  [ -s "$out/$1.ogg" ] && return
  mkdir -p "$out/$(dirname "$1")"
  ffmpeg -v error -nostdin -i "$sfx/$2.wav" -af "$3" -ar 44100 -ac 1 -c:a libvorbis -q:a 2 -map_metadata -1 -fflags +bitexact -flags:a +bitexact -y "$out/$1.part.ogg"
  mv "$out/$1.part.ogg" "$out/$1.ogg"; echo "made $1.ogg"
}
make mc/horror/mc-ambient-cave-1 hum "volume=0.8"
make mc/horror/mc-ambient-cave-2 hum "asetrate=36000,volume=0.6"
make mc/blocks/mc-block-chest-open thud "volume=0.9"
make mc/mobs/mc-alexs-caves-spec-moth-idle tick "volume=0.9"
make bgm/boss/bgm-alexs-caves-spec-boss hum "aloop=loop=5:size=22050,volume=0.7"
