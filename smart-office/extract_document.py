import csv
import io
import json
import os
import sys
from datetime import date, datetime

MAX_TEXT_CHARS = 120_000
MAX_CELL_CHARS = 4_000
MAX_TABLE_ROWS = 100_000
MAX_TABLE_COLUMNS = 200
MAX_TABLE_CELLS = 2_000_000
PREVIEW_ROWS = 50
SUPPORTED_EXTENSIONS = {
    ".docx", ".xlsx", ".pptx", ".pdf", ".txt", ".md", ".csv", ".json", ".log",
}


def clean(value, limit=MAX_CELL_CHARS):
    if value is None:
        return ""
    if isinstance(value, bool):
        return "Ha" if value else "Yo'q"
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d %H:%M:%S")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float):
        text = repr(value)
    else:
        text = str(value)
    return text.replace("\x00", "").replace("\r\n", "\n").strip()[:limit]


def limit_text(value, limit=MAX_TEXT_CHARS):
    text = str(value or "")
    return text[:limit], len(text) > limit


def build_text(sections, limit=MAX_TEXT_CHARS):
    text = "\n\n".join(str(section).strip() for section in sections if str(section or "").strip())
    return limit_text(text, limit)


def table_text(headers, rows):
    lines = ["\t".join(clean(header) for header in headers)] if headers else []
    lines.extend("\t".join(clean(cell) for cell in row) for row in rows)
    return "\n".join(lines)


def check_table_size(headers, row_count, full):
    width = max(len(headers or []), 1)
    if width > MAX_TABLE_COLUMNS or row_count > MAX_TABLE_ROWS or width * row_count > MAX_TABLE_CELLS:
        if full:
            raise ValueError(
                "Hujjat chegaradan katta: eng ko'pi 100 000 qator, 200 ustun va 2 000 000 katak bo'lishi mumkin."
            )
        return False
    return True


def normalize_table(rows):
    if not rows:
        return [], []
    headers = [clean(cell) or f"Ustun {index + 1}" for index, cell in enumerate(rows[0])]
    width = len(headers)
    data = [
        [clean(cell) for cell in list(row[:width]) + [""] * max(0, width - len(row))]
        for row in rows[1:]
    ]
    return headers, data


def largest_table(tables):
    best = None
    best_cells = -1
    for table in tables:
        cells = table.get("row_count", 0) * table.get("column_count", 0)
        if cells > best_cells:
            best = table
            best_cells = cells
    return best


def read_docx(target, mode, max_text):
    from docx import Document

    document = Document(target)
    paragraphs = [clean(paragraph.text) for paragraph in document.paragraphs]
    paragraphs = [paragraph for paragraph in paragraphs if paragraph]
    tables = []
    total_rows = 0
    max_columns = 0

    for table in document.tables:
        rows = [[clean(cell.text.replace("\n", " ")) for cell in row.cells] for row in table.rows]
        rows = [row for row in rows if any(cell for cell in row)]
        if not rows:
            continue
        headers, data = normalize_table(rows)
        row_count = len(data)
        column_count = len(headers)
        total_rows += row_count
        max_columns = max(max_columns, column_count)
        check_table_size(headers, row_count, mode == "full")
        tables.append({
            "headers": headers,
            "rows": data if mode == "full" else data[:PREVIEW_ROWS],
            "row_count": row_count,
            "column_count": column_count,
        })

    sections = list(paragraphs)
    for index, table in enumerate(tables, start=1):
        sections.append(f"Jadval {index} ({table['row_count']} qator, {table['column_count']} ustun):\n" + table_text(table["headers"], table["rows"]))

    text, truncated = build_text(sections, max_text)
    source_table = largest_table(tables)
    source = {
        "format": "table" if source_table and source_table["row_count"] else "text",
        "headers": source_table["headers"] if source_table else [],
        "rows": source_table["rows"] if source_table else [],
        "lines": paragraphs,
        "row_count": source_table["row_count"] if source_table else 0,
        "column_count": source_table["column_count"] if source_table else 0,
    }
    stats = {
        "paragraphs": len(paragraphs),
        "tables": len(tables),
        "table_rows": total_rows,
        "table_columns": max_columns,
        "chars": len(text),
    }
    return text, source, stats, truncated or (mode == "text" and any(table["row_count"] > len(table["rows"]) for table in tables))


def read_xlsx(target, mode, max_text):
    from openpyxl import load_workbook

    workbook = load_workbook(target, read_only=True, data_only=True)
    sheets = []
    sections = []
    total_rows = 0
    max_columns = 0

    try:
        for worksheet in workbook.worksheets:
            headers = []
            rows = []
            row_count = 0
            column_count = 0
            for raw in worksheet.iter_rows(values_only=True):
                cells = [clean(value) for value in raw]
                while cells and cells[-1] == "":
                    cells.pop()
                if not any(cells):
                    continue
                row_count += 1
                column_count = max(column_count, len(cells))
                if not headers:
                    headers = [cell or f"Ustun {index + 1}" for index, cell in enumerate(cells)]
                    continue
                padded = cells[:len(headers)] + [""] * max(0, len(headers) - len(cells))
                if mode == "full":
                    rows.append(padded)
                elif len(rows) < PREVIEW_ROWS:
                    rows.append(padded)
            data_rows = max(0, row_count - (1 if headers else 0))
            check_table_size(headers, data_rows, mode == "full")
            total_rows += data_rows
            max_columns = max(max_columns, column_count)
            sheets.append({
                "name": worksheet.title,
                "headers": headers,
                "rows": rows,
                "row_count": data_rows,
                "column_count": column_count,
            })
            sections.append(
                f"Varaq: {worksheet.title} ({data_rows} qator, {column_count} ustun)\n" + table_text(headers, rows)
            )
    finally:
        workbook.close()

    text, truncated = build_text(sections, max_text)
    source_sheet = max(sheets, key=lambda item: item["row_count"] * max(item["column_count"], 1), default=None)
    source = {
        "format": "table" if source_sheet and source_sheet["row_count"] else "text",
        "headers": source_sheet["headers"] if source_sheet else [],
        "rows": source_sheet["rows"] if source_sheet else [],
        "lines": text.split("\n") if not source_sheet else [],
        "row_count": source_sheet["row_count"] if source_sheet else 0,
        "column_count": source_sheet["column_count"] if source_sheet else 0,
        "sheet": source_sheet["name"] if source_sheet else "",
    }
    stats = {
        "sheets": len(sheets),
        "rows": total_rows,
        "columns": max_columns,
        "chars": len(text),
    }
    return text, source, stats, truncated or (mode == "text" and any(sheet["row_count"] > len(sheet["rows"]) for sheet in sheets))


def read_pptx(target, mode, max_text):
    from pptx import Presentation

    presentation = Presentation(target)
    slides = []
    sections = []
    table_count = 0

    for number, slide in enumerate(presentation.slides, start=1):
        texts = []
        tables = []
        for shape in slide.shapes:
            if shape.has_text_frame:
                for paragraph in shape.text_frame.paragraphs:
                    value = clean(paragraph.text)
                    if value:
                        texts.append(value)
            if getattr(shape, "has_table", False):
                rows = [[clean(cell.text.replace("\n", " ")) for cell in row.cells] for row in shape.table.rows]
                rows = [row for row in rows if any(cell for cell in row)]
                if rows:
                    headers, data = normalize_table(rows)
                    check_table_size(headers, len(data), mode == "full")
                    tables.append({"headers": headers, "rows": data if mode == "full" else data[:PREVIEW_ROWS], "row_count": len(data), "column_count": len(headers)})
                    table_count += 1
        slides.append({
            "number": number,
            "title": texts[0] if texts else f"Slayd {number}",
            "bullets": texts,
            "tables": tables,
        })
        section = [f"Slayd {number}: {slides[-1]['title']}", *texts[1:]]
        for index, table in enumerate(tables, start=1):
            section.append(f"Jadval {index}:\n" + table_text(table["headers"], table["rows"]))
        sections.append("\n".join(section))

    text, truncated = build_text(sections, max_text)
    lines = [line for section in sections for line in section.split("\n") if line.strip()]
    source = {"format": "text", "headers": [], "rows": [], "lines": lines, "row_count": 0, "column_count": 0}
    stats = {"slides": len(slides), "tables": table_count, "chars": len(text)}
    return text, source, stats, truncated


def read_pdf(target, mode, max_text):
    from pypdf import PdfReader

    reader = PdfReader(target)
    pages = []
    sections = []
    for number, page in enumerate(reader.pages, start=1):
        value = clean(page.extract_text() or "")
        pages.append({"number": number, "text": value})
        if value:
            sections.append(f"Sahifa {number}:\n{value}")

    text, truncated = build_text(sections, max_text)
    lines = [line for section in sections for line in section.split("\n") if line.strip()]
    source = {"format": "text", "headers": [], "rows": [], "lines": lines, "row_count": 0, "column_count": 0}
    stats = {"pages": len(pages), "chars": len(text)}
    return text, source, stats, truncated


def decode_text_file(target):
    with open(target, "rb") as handle:
        raw = handle.read()
    for encoding in ("utf-8-sig", "utf-8", "utf-16", "cp1251", "latin-1"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


def detect_csv_dialect(sample):
    try:
        return csv.Sniffer().sniff(sample, delimiters="\t;,|").delimiter
    except csv.Error:
        for delimiter in ("\t", ";", ","):
            if sample.count(delimiter) >= 1:
                return delimiter
        return ","


def read_text_document(target, extension, mode, max_text):
    content = decode_text_file(target)
    lines = [clean(line) for line in content.splitlines()]
    non_empty = [line for line in lines if line]
    source = {"format": "text", "headers": [], "rows": [], "lines": non_empty, "row_count": 0, "column_count": 0}
    truncated = False

    if extension == ".csv":
        delimiter = detect_csv_dialect("\n".join(non_empty[:20]))
        rows = [[clean(cell) for cell in row] for row in csv.reader(io.StringIO(content), delimiter=delimiter)]
        rows = [row for row in rows if any(cell for cell in row)]
        headers, data = normalize_table(rows)
        width = max([len(headers)] + [len(row) for row in data], default=0)
        if width >= 2:
            check_table_size(headers, len(data), mode == "full")
            preview = data if mode == "full" else data[:PREVIEW_ROWS]
            text, truncated = build_text([table_text(headers, preview)], max_text)
            source = {
                "format": "table",
                "headers": headers,
                "rows": preview,
                "lines": non_empty,
                "row_count": len(data),
                "column_count": len(headers),
            }
            return text, source, {"rows": len(data), "columns": len(headers), "chars": len(text)}, truncated or len(data) > len(preview)

    text, truncated = build_text(non_empty, max_text)
    return text, source, {"lines": len(non_empty), "chars": len(text)}, truncated


def read_document(payload):
    target = os.path.abspath(str(payload.get("path") or ""))
    mode = "full" if payload.get("mode") == "full" else "text"
    max_text = int(payload.get("max_text_chars") or MAX_TEXT_CHARS)
    max_text = max(1_000, min(max_text, MAX_TEXT_CHARS))
    if not target or not os.path.isfile(target):
        raise ValueError("O'qiladigan fayl topilmadi.")

    extension = os.path.splitext(target)[1].lower()
    if extension not in SUPPORTED_EXTENSIONS:
        raise ValueError(f"Bu fayl turi o'qilmaydi: {extension or 'kengaytmasiz'}")

    if extension == ".docx":
        kind = "word"
        text, source, stats, truncated = read_docx(target, mode, max_text)
    elif extension == ".xlsx":
        kind = "excel"
        text, source, stats, truncated = read_xlsx(target, mode, max_text)
    elif extension == ".pptx":
        kind = "powerpoint"
        text, source, stats, truncated = read_pptx(target, mode, max_text)
    elif extension == ".pdf":
        kind = "pdf"
        text, source, stats, truncated = read_pdf(target, mode, max_text)
    else:
        kind = "text"
        text, source, stats, truncated = read_text_document(target, extension, mode, max_text)

    if mode == "text":
        source["rows"] = source.get("rows", [])[:PREVIEW_ROWS]

    return {
        "ok": True,
        "kind": kind,
        "extension": extension,
        "name": os.path.basename(target),
        "path": target,
        "text": text,
        "source": source,
        "stats": stats,
        "truncated": bool(truncated),
    }


def main():
    try:
        payload = json.loads(sys.stdin.read() or "{}")
        result = read_document(payload)
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
    except Exception as error:
        message = str(error).strip() or "Hujjatni o'qib bo'lmadi."
        sys.stdout.write(json.dumps({"ok": False, "error": message}, ensure_ascii=False))


if __name__ == "__main__":
    main()
