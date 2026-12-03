"""Generate expressive Chinese neural voice packs for Cyber Neko (avatar 12) and Officer (avatar 13).

Uses Microsoft Edge Neural TTS via `uvx edge-tts`, then trims silence, applies clean
vocal EQ + loudness normalization via `ffmpeg`, and writes compact 44.1 kHz mono MP3s
to `public/sfx/`.

Usage:
  python3 scripts/generate_avatar_voices.py
"""

from __future__ import annotations

import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "public" / "sfx"

# (filename, voice, rate, pitch, text)
CLIPS: list[tuple[str, str, str, str, str]] = [
    # 12: CYBER NEKO (赛博猫耳) — lively anime catgirl voice (XiaoyiNeural, higher pitch)
    ("voice_select_12.mp3", "zh-CN-XiaoyiNeural", "+10%", "+14Hz", "喵呜，赛博猫耳上线，准备飙车咯！"),
    ("voice_atk_12.mp3", "zh-CN-XiaoyiNeural", "+24%", "+18Hz", "哈呀！"),
    ("voice_atk_heavy_12.mp3", "zh-CN-XiaoyiNeural", "+18%", "+16Hz", "赛博猫爪，飞吧！"),
    ("voice_hurt_12.mp3", "zh-CN-XiaoyiNeural", "+20%", "+20Hz", "喵呜，好痛！"),
    ("voice_ko_12.mp3", "zh-CN-XiaoyiNeural", "+6%", "+12Hz", "呜哇，猫耳信号断开啦！"),
    # 13: OFFICER (酷飒女警) — crisp, cool tactical officer voice (XiaoxiaoNeural, firmer tone)
    ("voice_select_13.mp3", "zh-CN-XiaoxiaoNeural", "+12%", "-8Hz", "特警就位，违章飙车的都停下！"),
    ("voice_atk_13.mp3", "zh-CN-XiaoxiaoNeural", "+22%", "-6Hz", "接招！"),
    ("voice_atk_heavy_13.mp3", "zh-CN-XiaoxiaoNeural", "+16%", "-8Hz", "别动，拿下！"),
    ("voice_hurt_13.mp3", "zh-CN-XiaoxiaoNeural", "+20%", "-4Hz", "唔，敢袭警！"),
    ("voice_ko_13.mp3", "zh-CN-XiaoxiaoNeural", "+6%", "-10Hz", "可恶，请求空中支援！"),
]


def probe_duration(path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "csv=p=0",
            str(path),
        ],
        text=True,
    ).strip()
    return float(out)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="vmoto_tts_") as td:
        tmp = Path(td)
        for fname, voice, rate, pitch, text in CLIPS:
            raw_mp3 = tmp / f"raw_{fname}"
            out_mp3 = OUT_DIR / fname
            subprocess.run(
                [
                    "uvx",
                    "edge-tts",
                    "--voice",
                    voice,
                    f"--rate={rate}",
                    f"--pitch={pitch}",
                    "--text",
                    text,
                    "--write-media",
                    str(raw_mp3),
                ],
                check=True,
            )

            # Trim leading/trailing silence, clean vocal HPF + subtle presence, loudness normalize
            af = (
                "highpass=f=95,"
                "equalizer=f=2800:t=q:w=1.2:g=2.5,"
                "silenceremove=start_periods=1:start_duration=0.01:start_threshold=-42dB,"
                "areverse,"
                "silenceremove=start_periods=1:start_duration=0.02:start_threshold=-42dB,"
                "areverse,"
                "loudnorm=I=-14:TP=-1.5:LRA=7"
            )
            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-v",
                    "error",
                    "-i",
                    str(raw_mp3),
                    "-af",
                    af,
                    "-ar",
                    "44100",
                    "-ac",
                    "1",
                    "-b:a",
                    "112k",
                    str(out_mp3),
                ],
                check=True,
            )
            dur = probe_duration(out_mp3)
            kb = out_mp3.stat().st_size / 1024.0
            print(f"  {fname:24s} dur={dur:.2f}s  size={kb:5.1f} KB  text={text}")


if __name__ == "__main__":
    main()
