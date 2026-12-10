"""Generate the fictional sample data (candidates.csv + resumes).

All names are invented, emails are example.org, phones are 555 numbers.
Run: python scripts/make_sample.py
"""

from __future__ import annotations

import csv
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
SAMPLE = ROOT / "sample"
RESUMES = SAMPLE / "resumes"

HEADERS = [
    "Candidate Name",
    "Email",
    "Phone Number",
    "Job Title",
    "Location",
    "Application Date",
    "Status",
    "Are you 18 or older?",
    "Are you authorized to work in the US?",
    "Are you willing to complete a fingerprint background check?",
    "Which shifts can you work?",
    "Do you have reliable transportation?",
    "CPR / First Aid certification?",
    "Years of relevant experience",
    "Experience summary",
    "Earliest start date",
    "Desired hours per week",
    "Resume File",
]

JOB = "Direct Support Professional - Roanoke"


def row(name, email, phone, location, date, shifts, exp, years, **kw):
    base = {
        "Candidate Name": name,
        "Email": email,
        "Phone Number": phone,
        "Job Title": JOB,
        "Location": location,
        "Application Date": date,
        "Status": kw.get("status", "New"),
        "Are you 18 or older?": kw.get("adult", "Yes"),
        "Are you authorized to work in the US?": kw.get("authorized", "Yes"),
        "Are you willing to complete a fingerprint background check?": kw.get("background", "Yes"),
        "Which shifts can you work?": shifts,
        "Do you have reliable transportation?": kw.get(
            "transport", "Yes, reliable transportation and valid driver's license"
        ),
        "CPR / First Aid certification?": kw.get("cpr", ""),
        "Years of relevant experience": years,
        "Experience summary": exp,
        "Earliest start date": kw.get("start", "Immediately"),
        "Desired hours per week": kw.get("hours", "40 hours per week"),
        "Resume File": kw.get("resume", ""),
    }
    return base


ROWS = [
    # Strong Call-now candidates
    row(
        "Alicia Grant",
        "alicia.grant@example.org",
        "(540) 555-0101",
        "Roanoke, VA",
        "2026-12-09",
        "Days, evenings, weekends",
        "Direct support professional for adults with developmental disabilities, in-home care",
        "6 years",
        cpr="CPR and First Aid, expires 2027-06",
        resume="alicia-grant.txt",
    ),
    row(
        "Marcus Bell",
        "marcus.bell@example.org",
        "540-555-0102",
        "Salem, VA",
        "2026-12-09",
        "Days, evenings, weekends",
        "CNA, home health, personal care aide",
        "4 years",
        cpr="CPR and First Aid certified",
        resume="marcus-bell.docx",
    ),
    row(
        "Priya Nair",
        "priya.nair@example.org",
        "5405550103",
        "Vinton, VA",
        "2026-12-08",
        "Days, evenings",
        "Behavior technician, developmental disabilities day program",
        "3 years",
        cpr="CPR certified, expires 2027-01",
        resume="priya-nair.pdf",
    ),
    row(
        "Jordan Ellis",
        "jordan.ellis@example.org",
        "(540) 555-0104",
        "Cave Spring, VA",
        "2026-12-08",
        "Evenings, weekends",
        "In-home caregiver, elder care, group home relief staff",
        "5 years",
        cpr="First Aid and CPR",
        hours="32 hours per week",
    ),
    row(
        "Tanya Brooks",
        "tanya.brooks@example.org",
        "(540) 555-0105",
        "Roanoke, VA",
        "2026-12-07",
        "Days, weekends",
        "Direct support, DD waiver in-home supports",
        "2 years",
        cpr="CPR, expires 2026-12",
        resume="tanya-brooks.txt",
    ),
    row(
        "Chris Dalton",
        "chris.dalton@example.org",
        "(540) 555-0106",
        "Hollins, VA",
        "2026-12-07",
        "Days, evenings, weekends",
        "PCA, behavioral health support",
        "3 years",
        cpr="CPR and First Aid",
    ),
    row(
        "Renee Fox",
        "renee.fox@example.org",
        "(540) 555-0107",
        "Botetourt, VA",
        "2026-12-06",
        "Days, evenings",
        "Home care aide, senior care",
        "7 years",
        cpr="CPR certified",
    ),
    row(
        "Sam Whitaker",
        "sam.whitaker@example.org",
        "(540) 555-0108",
        "Roanoke, VA",
        "2026-12-06",
        "Weekends, evenings",
        "Direct support professional, community engagement",
        "1 year",
        cpr="First Aid",
        hours="24 hours per week",
        start="2026-12-21",
    ),
    # Review candidates
    row(
        "Kelly Tran",
        "kelly.tran@example.org",
        "(540) 555-0109",
        "Roanoke, VA",
        "2026-12-05",
        "Days",
        "Retail customer service, volunteer with special needs ministry",
        "1 year",
    ),
    row(
        "Devon Price",
        "devon.price@example.org",
        "(540) 555-0110",
        "Salem, VA",
        "2026-12-05",
        "Evenings",
        "Warehouse and delivery driving",
        "2 years",
        hours="20 hours per week",
    ),
    row(
        "Marta Ruiz",
        "marta.ruiz@example.org",
        "(540) 555-0111",
        "Roanoke, VA",
        "2026-12-04",
        "Days, weekends",
        "Caregiver for family member, housekeeping",
        "3 years",
        transport="Yes, reliable transportation",
    ),
    row(
        "Ben Carter",
        "ben.carter@example.org",
        "(540) 555-0112",
        "Christiansburg, VA",
        "2026-12-04",
        "Days, evenings",
        "Mental health peer support volunteer",
        "1 year",
        cpr="CPR, expires 2025-03",
    ),
    row(
        "Holly Nguyen",
        "holly.nguyen@example.org",
        "(540) 555-0113",
        "Roanoke, VA",
        "2026-12-03",
        "Weekends",
        "CNA student, clinical rotations",
        "0 years",
        hours="16 hours per week",
    ),
    row(
        "Victor Lane",
        "victor.lane@example.org",
        "(540) 555-0114",
        "Daleville, VA",
        "2026-12-03",
        "Days",
        "School bus aide, special education classroom aide",
        "4 years",
    ),
    row(
        "Grace Miller",
        "grace.miller@example.org",
        "(540) 555-0115",
        "Roanoke, VA",
        "2026-12-02",
        "Evenings, weekends",
        "Restaurant server, babysitting",
        "2 years",
        transport="Reliable transportation",
    ),
    row(
        "Omar Haddad",
        "omar.haddad@example.org",
        "(540) 555-0116",
        "Salem, VA",
        "2026-12-02",
        "Days, evenings, weekends",
        "Home health aide trainee",
        "0 years",
        start="2027-01-05",
    ),
    row(
        "Nina Petrova",
        "nina.petrova@example.org",
        "(540) 555-0117",
        "Vinton, VA",
        "2026-12-01",
        "Days",
        "Elder care companion",
        "6 years",
        hours="24 hours per week",
    ),
    row(
        "Luke Sanders",
        "luke.sanders@example.org",
        "(540) 555-0118",
        "Roanoke, VA",
        "2026-12-01",
        "Evenings",
        "Security guard, first responder volunteer",
        "3 years",
        cpr="CPR and First Aid",
    ),
    # Missing info
    row(
        "Erin Walsh",
        "erin.walsh@example.org",
        "",
        "Roanoke, VA",
        "2026-12-09",
        "Days, evenings, weekends",
        "Direct support professional, in-home care",
        "5 years",
        cpr="CPR and First Aid",
    ),
    row(
        "Paul Greene",
        "paul.greene@example.org",
        "(540) 555-0120",
        "Salem, VA",
        "2026-12-08",
        "",
        "CNA, home health",
        "4 years",
    ),
    row(
        "Dana Kim",
        "dana.kim@example.org",
        "",
        "Roanoke, VA",
        "2026-12-07",
        "",
        "Caregiver",
        "2 years",
    ),
    row(
        "Ruth Alvarez",
        "ruth.alvarez@example.org",
        "(540) 555-0122",
        "Roanoke, VA",
        "2026-12-06",
        "",
        "Group home staff",
        "3 years",
        cpr="CPR",
    ),
    row(
        "Tom Becker",
        "",
        "(540) 555-0123",
        "Hollins, VA",
        "2026-12-05",
        "",
        "Delivery driver",
        "1 year",
    ),
    # Not eligible (human confirms)
    row(
        "Young Applicant",
        "young.applicant@example.org",
        "(540) 555-0124",
        "Roanoke, VA",
        "2026-12-09",
        "Days, weekends",
        "Babysitting",
        "0 years",
        adult="No",
    ),
    row(
        "Far Away",
        "far.away@example.org",
        "(804) 555-0125",
        "Richmond, VA",
        "2026-12-08",
        "Days, evenings, weekends",
        "Direct support professional",
        "5 years",
        cpr="CPR and First Aid",
    ),
    row(
        "Night Only",
        "night.only@example.org",
        "(540) 555-0126",
        "Roanoke, VA",
        "2026-12-07",
        "Overnights only",
        "CNA, night shift hospital",
        "4 years",
        cpr="CPR",
    ),
    row(
        "No Background",
        "no.background@example.org",
        "(540) 555-0127",
        "Roanoke, VA",
        "2026-12-06",
        "Days, evenings",
        "Home care aide",
        "3 years",
        background="No",
    ),
    row(
        "Not Authorized",
        "not.authorized@example.org",
        "(540) 555-0128",
        "Salem, VA",
        "2026-12-05",
        "Days, weekends",
        "Caregiver",
        "2 years",
        authorized="No",
    ),
    # Duplicates (older applications for two people above)
    row(
        "Alicia Grant",
        "alicia.grant@example.org",
        "(540) 555-0101",
        "Roanoke, VA",
        "2026-11-15",
        "Days",
        "Direct support professional",
        "6 years",
        status="No-show",
    ),
    row(
        "Marcus Bell",
        "marcus.bell@example.org",
        "540-555-0102",
        "Salem, VA",
        "2026-10-20",
        "Evenings",
        "CNA",
        "4 years",
        status="Reviewed",
    ),
]

RESUME_TEXTS = {
    "alicia-grant.txt": (
        "Alicia Grant\nalicia.grant@example.org | (540) 555-0101 | Roanoke, VA\n\n"
        "Direct Support Professional with 6 years supporting adults with developmental "
        "disabilities in in-home care and community engagement. CPR and First Aid, "
        "expires 2027-06. Reliable transportation and valid driver's license. "
        "Available days, evenings, and weekends. Can start immediately, 40 hours per week.\n"
    ),
    "tanya-brooks.txt": (
        "Tanya Brooks\ntanya.brooks@example.org | Roanoke, VA\n\n"
        "2 years DD waiver in-home supports as a direct support professional. "
        "CPR certified. Days and weekends.\n"
    ),
    "unmatched-person.txt": (
        "Casey Unmatched\ncasey.unmatched@example.org | (540) 555-0199 | Roanoke, VA\n\n"
        "Caregiver with 3 years home care experience. This resume has no matching "
        "candidate row in the sample CSV, so it should land on Unmatched resumes.\n"
    ),
}

DOCX_TEXT = {
    "marcus-bell.docx": [
        "Marcus Bell",
        "marcus.bell@example.org | 540-555-0102 | Salem, VA",
        "CNA with 4 years home health and personal care aide experience.",
        "CPR and First Aid certified. Reliable transportation, valid driver's license.",
        "Available days, evenings, weekends. 40 hours per week, start immediately.",
    ],
    "jordan-ellis.docx": [
        "Jordan Ellis",
        "jordan.ellis@example.org | Cave Spring, VA",
        "In-home caregiver and group home relief staff, 5 years elder care.",
        "First Aid and CPR. Evenings and weekends, 32 hours per week.",
    ],
}

PDF_TEXT = {
    "priya-nair.pdf": [
        "Priya Nair",
        "priya.nair@example.org | Vinton, VA",
        "Behavior technician, developmental disabilities day program, 3 years.",
        "CPR certified, expires 2027-01. Days and evenings.",
        "Reliable transportation and valid driver's license.",
    ],
}


def write_docx(path: Path, lines: list[str]) -> None:
    paragraphs = "".join(f"<w:p><w:r><w:t>{escape(line)}</w:t></w:r></w:p>" for line in lines)
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{paragraphs}</w:body></w:document>"
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        "</Types>"
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="word/document.xml"/></Relationships>'
    )
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", rels)
        archive.writestr("word/document.xml", document)


def write_pdf(path: Path, lines: list[str]) -> None:
    """Minimal one-page PDF with extractable text (no dependencies)."""
    content_lines = []
    y = 750
    for line in lines:
        safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        content_lines.append(f"BT /F1 12 Tf 50 {y} Td ({safe}) Tj ET")
        y -= 22
    stream = "\n".join(content_lines).encode("utf-8")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for index, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{index} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n".encode()
    out += b"0000000000 65535 f \n"
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode()
    out += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n" f"startxref\n{xref}\n%%EOF\n"
    ).encode()
    path.write_bytes(bytes(out))


def main() -> None:
    RESUMES.mkdir(parents=True, exist_ok=True)
    with (SAMPLE / "candidates.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=HEADERS)
        writer.writeheader()
        writer.writerows(ROWS)
    for name, text in RESUME_TEXTS.items():
        (RESUMES / name).write_text(text, encoding="utf-8")
    for name, lines in DOCX_TEXT.items():
        write_docx(RESUMES / name, lines)
    for name, lines in PDF_TEXT.items():
        write_pdf(RESUMES / name, lines)
    print(
        f"Wrote {len(ROWS)} sample rows and "
        f"{len(RESUME_TEXTS) + len(DOCX_TEXT) + len(PDF_TEXT)} resumes to {SAMPLE}"
    )


if __name__ == "__main__":
    main()
