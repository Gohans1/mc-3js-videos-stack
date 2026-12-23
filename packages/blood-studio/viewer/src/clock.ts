import type { Playback } from "./messages";
import type { ViewCommand } from "./session";

export class Clock implements Playback {
  time = 0;
  playing: boolean;
  loop = true;
  rate = 1;

  constructor(
    public duration: number,
    autoplay: boolean,
  ) {
    this.playing = autoplay && duration > 0;
  }

  start(duration: number, playing: boolean) {
    this.duration = duration;
    this.time = 0;
    this.playing = playing && duration > 0;
  }

  apply(command: ViewCommand): boolean {
    switch (command.type) {
      case "play":
        if (this.duration <= 0) return true;
        if (!this.loop && this.time >= this.duration) this.time = 0;
        this.playing = true;
        return true;
      case "pause":
        this.playing = false;
        return true;
      case "seek":
        this.time = Math.min(this.duration, Math.max(0, command.time));
        return true;
      case "rate":
        this.rate = Math.min(4, Math.max(0.1, command.rate));
        return true;
      case "loop":
        this.loop = command.loop;
        return true;
      default:
        return false;
    }
  }

  advance(seconds: number): boolean {
    if (!this.playing) return false;
    const next = this.time + seconds * this.rate;
    if (next < this.duration) this.time = next;
    else if (this.loop) this.time = next % this.duration;
    else {
      this.time = this.duration;
      this.playing = false;
      return true;
    }
    return false;
  }

  playback(): Playback {
    const { duration, time, playing, loop, rate } = this;
    return { duration, time, playing, loop, rate };
  }
}
