"""
audio_to_text (MediaConvertEngine._audio_to_text, faster-whisper).

The real model needs a one-off download from huggingface.co, which the
development sandbox can't reach — test_real_model_transcribes skips there
and runs anywhere the model can load. Everything else uses a stand-in
model so the ffmpeg pre-processing, output formats, limits and error
handling are all exercised for real.
"""
import io
import os
import shutil
import subprocess
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from services.engines import MediaConvertEngine  # noqa: E402
from services.engines import media_convert  # noqa: E402

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not installed")
ENGINE = MediaConvertEngine()


def _tone(seconds=2, fmt="mp3") -> bytes:
    return subprocess.run(
        ["ffmpeg", "-f", "lavfi", "-i", f"sine=f=440:d={seconds}", "-f", fmt, "-"], capture_output=True, check=True
    ).stdout


class _Seg:
    def __init__(self, start, end, text):
        self.start, self.end, self.text = start, end, text


class _FakeModel:
    def __init__(self):
        self.calls = []

    def transcribe(self, path, **kwargs):
        self.calls.append((path, kwargs))
        segs = [_Seg(0, 1.2, " Hello there."), _Seg(1.3, 2.0, " How are you?"), _Seg(5.0, 6.0, " New topic.")]
        return iter(segs), type("Info", (), {"language": kwargs.get("language") or "en"})()


@pytest.fixture()
def fake_model(monkeypatch):
    model = _FakeModel()
    monkeypatch.setattr(media_convert, "_whisper_model", lambda: model)
    return model


def _run(data, **opts):
    return ENGINE.process(io.BytesIO(data), {"tool_name": "audio_to_text", **opts})


def test_txt_groups_paragraphs_by_pauses(fake_model):
    result = _run(_tone())
    assert result.ok, result.error
    assert result.output_bytes.decode() == "Hello there. How are you?\n\nNew topic.\n"
    assert result.meta["language"] == "en" and result.meta["segments"] == 3
    assert abs(result.meta["duration_seconds"] - 2.0) < 0.1
    # Whisper got a 16kHz mono wav, not the raw upload.
    assert fake_model.calls[0][0].endswith("audio.wav")


def test_srt_and_vtt(fake_model):
    srt = _run(_tone(), format="srt").output_bytes.decode()
    assert srt.startswith("1\n00:00:00,000 --> 00:00:01,200\nHello there.\n")
    assert "3\n00:00:05,000 --> 00:00:06,000\nNew topic." in srt
    vtt = _run(_tone(), format="vtt").output_bytes.decode()
    assert vtt.startswith("WEBVTT\n\n00:00:00.000 --> 00:00:01.200\nHello there.")


def test_language_is_passed_through_and_auto_means_detect(fake_model):
    _run(_tone(), language="sw")
    _run(_tone(), language="auto")
    assert fake_model.calls[0][1]["language"] == "sw"
    assert fake_model.calls[1][1]["language"] is None
    unsupported = _run(_tone(), language="zu")  # not in Whisper's language list
    assert unsupported.ok is False and unsupported.refundable is False


def test_video_input_works(fake_model):
    video = subprocess.run(
        ["ffmpeg", "-f", "lavfi", "-i", "testsrc=d=1:s=64x64", "-f", "lavfi", "-i", "sine=d=1",
         "-shortest", "-f", "matroska", "-"], capture_output=True, check=True,
    ).stdout
    assert _run(video).ok


def test_user_errors_are_not_refundable(fake_model, monkeypatch):
    junk = _run(b"definitely not audio")
    assert junk.ok is False and junk.refundable is False
    bad_fmt = _run(_tone(), format="docx")
    assert bad_fmt.ok is False and bad_fmt.refundable is False
    monkeypatch.setenv("WHISPER_MAX_SECONDS", "1")
    too_long = _run(_tone(seconds=3))
    assert too_long.ok is False and too_long.refundable is False and "limit" in too_long.error


def test_model_unavailable_is_refundable(monkeypatch):
    def unavailable():
        raise media_convert.TranscriptionModelUnavailable("blocked")

    monkeypatch.setattr(media_convert, "_whisper_model", unavailable)
    result = _run(_tone())
    assert result.ok is False and result.refundable is True
    assert "temporarily unavailable" in result.error


def test_real_model_transcribes():
    try:
        media_convert._whisper_model()
    except media_convert.TranscriptionModelUnavailable as exc:
        pytest.skip(f"Whisper model not loadable here: {exc}")
    result = _run(_tone(seconds=3, fmt="wav"))
    assert result.ok, result.error  # a pure tone: no words, but a clean result
