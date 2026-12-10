"""Resume text extraction (PDF/DOCX/TXT) and candidate matching."""

from __future__ import annotations

import re
import zipfile
from dataclasses import dataclass
from pathlib import Path
from xml.etree import ElementTree

from .ingest import Candidate
from .normalize import normalize_email, phone_digits

SUPPORTED = {".pdf", ".docx", ".txt", ".md"}


@dataclass
class Resume:
    path: Path
    text: str = ""
    error: str = ""
    matched_to: str = ""


def extract_docx_text(path: Path) -> str:
    """DOCX is a zip of XML; stdlib only, no python-docx needed."""
    with zipfile.ZipFile(path) as archive:
        xml = archive.read("word/document.xml")
    root = ElementTree.fromstring(xml)
    namespace = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    paragraphs = []
    for para in root.iter("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}p"):
        texts = [node.text or "" for node in para.iterfind(".//w:t", namespace)]
        if texts:
            paragraphs.append("".join(texts))
    return "\n".join(paragraphs)


def extract_pdf_text(path: Path) -> str:
    from pypdf import PdfReader

    reader = PdfReader(str(path))
    return "\n".join((page.extract_text() or "") for page in reader.pages)


def extract_text(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        return extract_pdf_text(path)
    if suffix == ".docx":
        return extract_docx_text(path)
    return path.read_text(encoding="utf-8", errors="replace")


def load_resumes(folder: str | Path | None) -> list[Resume]:
    if folder is None:
        return []
    folder = Path(folder)
    if not folder.exists():
        raise FileNotFoundError(f"Resumes folder not found: {folder}")
    resumes: list[Resume] = []
    for path in sorted(folder.iterdir()):
        if not path.is_file() or path.suffix.lower() not in SUPPORTED:
            continue
        resume = Resume(path=path)
        try:
            resume.text = extract_text(path)
            if not resume.text.strip():
                resume.error = "No extractable text (scanned image PDF?)"
        except Exception as exc:  # unreadable files are flagged, never fatal
            resume.error = f"Could not read file: {exc}"
        resumes.append(resume)
    return resumes


def _emails_in(text: str) -> set[str]:
    return {normalize_email(m) for m in re.findall("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+", text)}


def _phones_in(text: str) -> set[str]:
    found = set()
    for match in re.findall("[0-9][0-9 .()-]{8,}[0-9]", text):
        digits = phone_digits(match)
        if len(digits) == 10:
            found.add(digits)
    return found


def match_resumes(candidates: list[Candidate], resumes: list[Resume]) -> list[Resume]:
    """Attach resume text to candidates; return unmatched resumes.

    Match order: resume filename from the CSV, email in text, phone in
    text, then filename containing the candidate's name. Anything else
    stays unmatched for a human to sort out — never guessed.
    """
    unmatched: list[Resume] = []
    for resume in resumes:
        target: Candidate | None = None
        filename = resume.path.name.lower()
        for candidate in candidates:
            if candidate.resume_file and Path(candidate.resume_file).name.lower() == filename:
                target = candidate
                break
        if target is None and resume.text:
            emails = _emails_in(resume.text)
            phones = _phones_in(resume.text)
            for candidate in candidates:
                if candidate.email and candidate.email in emails:
                    target = candidate
                    break
                if candidate.phone and phone_digits(candidate.phone) in phones:
                    target = candidate
                    break
        if target is None:
            stem = re.sub("[^a-z]+", " ", resume.path.stem.lower())
            for candidate in candidates:
                tokens = [t for t in candidate.name.lower().split() if len(t) > 2]
                if tokens and all(token in stem for token in tokens):
                    target = candidate
                    break
        if target is None:
            unmatched.append(resume)
        else:
            resume.matched_to = target.name
            target.matched_resume = resume.path.name
            if resume.text and resume.text not in target.resume_text:
                target.resume_text = (target.resume_text + "\n" + resume.text).strip()
            if resume.error:
                target.flags.append(f"Resume {resume.path.name}: {resume.error}")
    return unmatched
