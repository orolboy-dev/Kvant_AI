import json
import sys
from collections import Counter
from pathlib import Path


def replace_in_paragraph(paragraph, replacements, applied, warnings):
    if paragraph is None:
        return False
    runs = list(getattr(paragraph, "runs", []) or [])
    if not runs:
        return False
    changed = False
    for replacement in replacements:
        old = replacement["old"]
        new = replacement["new"]
        search_from = 0
        local_count = 0
        while True:
            text = "".join(run.text for run in runs)
            index = text.find(old, search_from)
            if index < 0:
                break
            end = index + len(old)
            offsets = []
            position = 0
            for run_index, run in enumerate(runs):
                run_end = position + len(run.text)
                offsets.append((position, run_end, run_index))
                position = run_end
            start_run_index = next((i for start, finish, i in offsets if start <= index < finish), None)
            end_run_index = next((i for start, finish, i in offsets if start < end <= finish), None)
            if start_run_index is None or end_run_index is None:
                break
            start_run = runs[start_run_index]
            end_run = runs[end_run_index]
            start_offset = index - sum(len(runs[i].text) for i in range(start_run_index))
            end_offset = end - sum(len(runs[i].text) for i in range(end_run_index))
            if start_run_index == end_run_index:
                start_run.text = start_run.text[:start_offset] + new + start_run.text[end_offset:]
            else:
                start_run.text = start_run.text[:start_offset] + new
                for i in range(start_run_index + 1, end_run_index):
                    runs[i].text = ""
                end_run.text = end_run.text[end_offset:]
            local_count += 1
            changed = True
            search_from = index + len(new)
            if local_count >= 1000:
                break
        if local_count:
            applied[old] += local_count
    return changed


def iter_table_paragraphs(table):
    for row in table.rows:
        for cell in row.cells:
            for paragraph in cell.paragraphs:
                yield paragraph
            for nested in cell.tables:
                yield from iter_table_paragraphs(nested)


def content_lines(content):
    if content == "":
        return []
    return content.replace("\r\n", "\n").replace("\r", "\n").split("\n")


def clear_docx_container(container):
    for table in list(container.tables):
        table._element.getparent().remove(table._element)
    paragraphs = list(container.paragraphs)
    if paragraphs:
        paragraphs[0].text = ""
        for paragraph in paragraphs[1:]:
            paragraph._element.getparent().remove(paragraph._element)
    else:
        container.add_paragraph("")


def rewrite_docx(document, content):
    from docx.oxml.ns import qn

    body = document._element.body
    for child in list(body):
        if child.tag != qn("w:sectPr"):
            body.remove(child)
    for section in document.sections:
        for container in (section.header, section.footer, section.first_page_header, section.first_page_footer):
            clear_docx_container(container)
    lines = content_lines(content)
    if not lines:
        document.add_paragraph("")
    else:
        for line in lines:
            document.add_paragraph(line)
    return True


def rewrite_xlsx(workbook, content):
    for sheet in workbook.worksheets:
        for merged_range in list(sheet.merged_cells.ranges):
            sheet.unmerge_cells(str(merged_range))
        for row in sheet.iter_rows():
            for cell in row:
                cell.value = None
    if not workbook.worksheets:
        workbook.create_sheet()
    sheet = workbook.worksheets[0]
    for index, line in enumerate(content_lines(content), start=1):
        sheet.cell(row=index, column=1, value=line)
    return True


def clear_shape_text(shape):
    if getattr(shape, "has_text_frame", False):
        shape.text_frame.clear()
    if getattr(shape, "has_table", False):
        for row in shape.table.rows:
            for cell in row.cells:
                cell.text = ""
    if hasattr(shape, "shapes"):
        for child in shape.shapes:
            clear_shape_text(child)


def rewrite_pptx(presentation, content):
    from pptx.util import Inches

    for slide in presentation.slides:
        for shape in slide.shapes:
            clear_shape_text(shape)
        if getattr(slide, "has_notes_slide", False):
            notes = slide.notes_slide.notes_text_frame
            if notes is not None:
                notes.clear()
    if not presentation.slides:
        presentation.slides.add_slide(presentation.slide_layouts[6])
    slide = presentation.slides[0]
    textbox = slide.shapes.add_textbox(
        Inches(0.75),
        Inches(0.75),
        presentation.slide_width - Inches(1.5),
        presentation.slide_height - Inches(1.5),
    )
    textbox.text_frame.word_wrap = True
    textbox.text_frame.text = content
    return True


def edit_docx(document, replacements, applied, warnings):
    changed = False
    paragraphs = list(document.paragraphs)
    for table in document.tables:
        paragraphs.extend(iter_table_paragraphs(table))
    for section in document.sections:
        for container in (section.header, section.footer, section.first_page_header, section.first_page_footer):
            paragraphs.extend(container.paragraphs)
            for table in container.tables:
                paragraphs.extend(iter_table_paragraphs(table))
    seen = set()
    for paragraph in paragraphs:
        if id(paragraph) in seen:
            continue
        seen.add(id(paragraph))
        changed = replace_in_paragraph(paragraph, replacements, applied, warnings) or changed
    return changed


def edit_xlsx(workbook, replacements, applied, warnings):
    changed = False
    for sheet in workbook.worksheets:
        for row in sheet.iter_rows():
            for cell in row:
                if not isinstance(cell.value, str) or cell.value.startswith("="):
                    continue
                value = cell.value
                for replacement in replacements:
                    old = replacement["old"]
                    if old in value:
                        count = value.count(old)
                        value = value.replace(old, replacement["new"])
                        applied[old] += count
                        changed = True
                if value != cell.value:
                    cell.value = value
    return changed


def iter_shape_paragraphs(shape):
    if getattr(shape, "has_text_frame", False):
        for paragraph in shape.text_frame.paragraphs:
            yield paragraph
    if getattr(shape, "has_table", False):
        for row in shape.table.rows:
            for cell in row.cells:
                for paragraph in cell.paragraphs:
                    yield paragraph
    if hasattr(shape, "shapes"):
        for child in shape.shapes:
            yield from iter_shape_paragraphs(child)


def edit_pptx(presentation, replacements, applied, warnings):
    changed = False
    for slide in presentation.slides:
        for shape in slide.shapes:
            for paragraph in iter_shape_paragraphs(shape):
                changed = replace_in_paragraph(paragraph, replacements, applied, warnings) or changed
        if getattr(slide, "has_notes_slide", False):
            notes = slide.notes_slide.notes_text_frame
            for paragraph in notes.paragraphs:
                changed = replace_in_paragraph(paragraph, replacements, applied, warnings) or changed
    return changed


def main():
    payload = json.load(sys.stdin)
    file_path = Path(payload["path"]).resolve()
    replacements = payload.get("replacements", [])
    rewrite = payload.get("rewrite") is True
    content = payload.get("content", "")
    if not isinstance(content, str):
        content = str(content)
    suffix = file_path.suffix.lower()
    applied = Counter()
    warnings = []
    changed = False
    if rewrite:
        if suffix == ".docx":
            from docx import Document
            document = Document(str(file_path))
            changed = rewrite_docx(document, content)
            if changed:
                document.save(str(file_path))
        elif suffix == ".xlsx":
            from openpyxl import load_workbook
            workbook = load_workbook(str(file_path))
            changed = rewrite_xlsx(workbook, content)
            if changed:
                workbook.save(str(file_path))
        elif suffix == ".pptx":
            from pptx import Presentation
            presentation = Presentation(str(file_path))
            changed = rewrite_pptx(presentation, content)
            if changed:
                presentation.save(str(file_path))
        else:
            raise ValueError("Bu fayl turi tahrirlanmaydi.")
        applied["Butun matn"] = 1
    elif suffix == ".docx":
        from docx import Document
        document = Document(str(file_path))
        changed = edit_docx(document, replacements, applied, warnings)
        if changed:
            document.save(str(file_path))
    elif suffix == ".xlsx":
        from openpyxl import load_workbook
        workbook = load_workbook(str(file_path))
        changed = edit_xlsx(workbook, replacements, applied, warnings)
        if changed:
            workbook.save(str(file_path))
    elif suffix == ".pptx":
        from pptx import Presentation
        presentation = Presentation(str(file_path))
        changed = edit_pptx(presentation, replacements, applied, warnings)
        if changed:
            presentation.save(str(file_path))
    else:
        raise ValueError("Bu fayl turi tahrirlanmaydi.")
    if not rewrite:
        for replacement in replacements:
            if not applied.get(replacement["old"]):
                warnings.append(f"Topilmadi: {replacement['old'][:80]}")
    print(json.dumps({
        "ok": True,
        "changed": changed,
        "applied": [{"old": old, "count": count} for old, count in applied.items()],
        "warnings": list(dict.fromkeys(warnings))[:200],
    }, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        sys.exit(1)
