import json
import re
import sys
from datetime import datetime
from pathlib import Path


def clean_text(value, limit=12000):
    if value is None:
        return ""
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(value)).strip()[:limit]


def text_lines(value, limit=100):
    if isinstance(value, list):
        items = [clean_text(item, 4000) for item in value]
    else:
        items = [part.strip() for part in clean_text(value).split("\n") if part.strip()]
    return [item for item in items if item][:limit]


def require_text(data, *keys):
    for key in keys:
        value = clean_text(data.get(key))
        if value:
            return value
    raise ValueError("Hujjat mazmuni yetarli emas.")


def formal_document_body(document_type, data, sender, recipient, sender_address):
    reason = clean_text(data.get("reason"), 8000).rstrip(" .!?;")
    if document_type == "ariza":
        return [
            f"Men, {sender_address} manzilida yashovchi {sender}, ushbu arizani {recipient} nomiga quyidagi maqsad bilan yuboraman: {reason}.",
            "Yuqoridagi sabab va maqsadga ko'ra, mening iltimosimni ijobiy hal etishingizni so'rayman.",
        ]
    if document_type == "tilxat":
        details = clean_text(data.get("sender_details"), 2000).rstrip(" ,.;")
        amount_or_item = clean_text(data.get("amount_or_item"), 2000).rstrip(" .!?;")
        deadline = clean_text(data.get("deadline"), 500).rstrip(" .!?;")
        return [
            f"Men, {details}, {sender}, ushbu tilxatni shu haqda yozib beramanki, {recipient} nomiga {reason} bo'yicha {amount_or_item} to'g'risida majburiyat qabul qilganman.",
            f"Bajarish muddati: {deadline}. Qabul qilgan majburiyatimni o'z vaqtida va to'liq bajarishga va'dam beraman.",
            "Ushbu majburiyatni o'z zimmamga olaman, bajarilmagan taqdirda qonun oldida javob beraman.",
        ]
    if document_type in {"tushuntirish", "tushuntirish xati"}:
        explanation = clean_text(data.get("explanation"), 8000)
        return [
            f"Men, {sender_address} manzilida yashovchi {sender}, {recipient} nomiga {reason} bo'yicha quyidagilarni rasmiy ravishda tushuntiraman.",
            explanation,
        ]
    return []


def word_table_data(data):
    table = data.get("table") if isinstance(data.get("table"), dict) else data
    headers = table.get("headers") if isinstance(table.get("headers"), list) else []
    rows = table.get("rows") if isinstance(table.get("rows"), list) else []
    if len(headers) > 200 or len(rows) > 100000:
        raise ValueError("Word jadvali chekaradan katta: eng ko'pi 100 000 qator va 200 ustun.")
    if any(isinstance(row, list) and len(row) > len(headers) for row in rows):
        raise ValueError("Word jadvalidagi qator ustunlar sonidan ortiq qiymatga ega.")
    headers = [clean_text(item, 500) for item in headers]
    rows = rows[:100000]
    if not headers or not rows:
        return None
    width = len(headers)
    if len(rows) * width > 2000000:
        raise ValueError("Word jadvali juda katta: 2 000 000 katakdan ortiq bo'lmasligi kerak.")
    normalized_rows = []
    for row in rows:
        values = row if isinstance(row, list) else [row]
        normalized_rows.append([clean_text(values[index] if index < len(values) else None, 4000) for index in range(width)])
    return {"headers": headers, "rows": normalized_rows}


def add_word_table(document, table_data):
    from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor

    headers = table_data["headers"]
    rows = table_data["rows"]
    table = document.add_table(rows=1, cols=len(headers))
    table.style = "Table Grid"
    table.autofit = False
    section = document.sections[-1]
    available = section.page_width.cm - section.left_margin.cm - section.right_margin.cm
    weights = []
    for column, header in enumerate(headers):
        sample = max([len(header)] + [len(row[column]) for row in rows[:30]])
        weights.append(min(max(sample + 2, 8), 32))
    total_weight = sum(weights)
    widths = [max(Cm(0.8), Cm(available * weight / total_weight)) for weight in weights]
    for column, width in enumerate(widths):
        table.columns[column].width = width

    header_row = table.rows[0]
    header_properties = header_row._tr.get_or_add_trPr()
    repeat_header = OxmlElement("w:tblHeader")
    repeat_header.set(qn("w:val"), "true")
    header_properties.append(repeat_header)
    font_size = Pt(12 if len(headers) <= 4 else 9 if len(headers) <= 8 else 7)
    for column, text in enumerate(headers):
        cell = header_row.cells[column]
        cell.width = widths[column]
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        cell.text = text
        shading = OxmlElement("w:shd")
        shading.set(qn("w:fill"), "1F4E78")
        cell._tc.get_or_add_tcPr().append(shading)
        paragraph = cell.paragraphs[0]
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        for run in paragraph.runs:
            run.bold = True
            run.font.size = font_size
            run.font.color.rgb = RGBColor(255, 255, 255)

    for row_index, values in enumerate(rows, 1):
        row = table.add_row()
        row_properties = row._tr.get_or_add_trPr()
        cant_split = OxmlElement("w:cantSplit")
        row_properties.append(cant_split)
        for column, text in enumerate(values):
            cell = row.cells[column]
            cell.width = widths[column]
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            cell.text = text
            if row_index % 2 == 0:
                shading = OxmlElement("w:shd")
                shading.set(qn("w:fill"), "F3F6FA")
                cell._tc.get_or_add_tcPr().append(shading)
            for paragraph in cell.paragraphs:
                paragraph.paragraph_format.space_after = Pt(0)
                for run in paragraph.runs:
                    run.font.size = font_size
    return table


def create_word_test(target, document, data):
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor

    questions = data.get("questions") if isinstance(data.get("questions"), list) else []
    if len(questions) > 1000:
        raise ValueError("Bitta Word testida 1000 ta savoldan ortiq bo'lmasligi kerak.")
    questions = questions[:1000]
    if not questions:
        raise ValueError("Test uchun savol-javoblar yetarli emas.")
    normalized = []
    for index, item in enumerate(questions, 1):
        if not isinstance(item, dict):
            raise ValueError(f"{index}-savol formati noto'g'ri.")
        question = clean_text(item.get("question"), 4000)
        answer = clean_text(item.get("answer"), 4000)
        if not question or not answer:
            raise ValueError(f"{index}-savol yoki uning javobi bo'sh.")
        options = [clean_text(option, 1000) for option in item.get("options", [])[:10]] if isinstance(item.get("options"), list) else []
        normalized.append({"question": question, "answer": answer, "options": [option for option in options if option]})

    normal = document.styles["Normal"]
    normal.font.name = "Times New Roman"
    normal.font.size = Pt(12)
    normal.font.color.rgb = RGBColor(0, 0, 0)
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), "Times New Roman")
    title = clean_text(data.get("title") or data.get("topic"), 500)
    heading = document.add_paragraph()
    heading.alignment = WD_ALIGN_PARAGRAPH.CENTER
    heading.paragraph_format.space_after = Pt(12)
    run = heading.add_run(title.upper())
    run.bold = True
    run.font.size = Pt(18)
    run.font.name = "Times New Roman"
    instruction = document.add_paragraph("Har bir savol uchun to'g'ri javobni belgilang. Javoblar kaliti oxirida berilgan.")
    instruction.paragraph_format.space_after = Pt(16)

    for index, item in enumerate(normalized, 1):
        paragraph = document.add_paragraph()
        paragraph.paragraph_format.keep_with_next = True
        paragraph.paragraph_format.space_before = Pt(8)
        paragraph.paragraph_format.space_after = Pt(4)
        run = paragraph.add_run(f"{index}. {item['question']}")
        run.bold = True
        for option_index, option in enumerate(item["options"]):
            option_paragraph = document.add_paragraph(option)
            option_paragraph.paragraph_format.left_indent = Cm(1)
            option_paragraph.paragraph_format.space_after = Pt(2)
            option_paragraph.paragraph_format.keep_with_next = option_index < len(item["options"]) - 1

    document.add_page_break()
    key_heading = document.add_paragraph()
    key_heading.alignment = WD_ALIGN_PARAGRAPH.CENTER
    key_run = key_heading.add_run("JAVOBLAR KALITI")
    key_run.bold = True
    key_run.font.size = Pt(16)
    key_heading.paragraph_format.space_after = Pt(12)
    columns = 4
    answer_table = document.add_table(rows=0, cols=columns)
    answer_table.style = "Table Grid"
    for start in range(0, len(normalized), 2):
        row = answer_table.add_row()
        for offset in range(2):
            item_index = start + offset
            number_cell = row.cells[offset * 2]
            answer_cell = row.cells[offset * 2 + 1]
            if item_index >= len(normalized):
                number_cell.text = ""
                answer_cell.text = ""
                continue
            number_cell.text = str(item_index + 1)
            answer_cell.text = normalized[item_index]["answer"]
            number_cell.paragraphs[0].runs[0].bold = True
            for cell in (number_cell, answer_cell):
                for paragraph in cell.paragraphs:
                    paragraph.paragraph_format.space_after = Pt(0)
                    for run in paragraph.runs:
                        run.font.size = Pt(9)
    document.core_properties.title = title
    document.core_properties.author = clean_text(data.get("sender"), 300)
    document.core_properties.last_modified_by = ""
    document.save(target)


def create_word(target, data):
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor

    document = Document()
    section = document.sections[0]
    section.page_width = Cm(21)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(2)
    section.bottom_margin = Cm(2)
    section.left_margin = Cm(2.3)
    section.right_margin = Cm(2.3)

    normal = document.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11)
    normal.font.color.rgb = RGBColor(31, 41, 55)
    normal.paragraph_format.line_spacing = 1.15
    normal.paragraph_format.space_after = Pt(7)
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")

    for style_name, size, color in [("Title", 18, "1F4E78"), ("Heading 1", 15, "1F4E78"), ("Heading 2", 12, "2F5597")]:
        style = document.styles[style_name]
        style.font.name = "Calibri"
        style.font.size = Pt(size)
        style.font.bold = True
        style.font.color.rgb = RGBColor.from_string(color)

    sender = clean_text(data.get("sender") or data.get("organization"), 300)
    sender_address = clean_text(data.get("sender_address"), 1500)
    contact = clean_text(data.get("contact"), 500)
    recipient = clean_text(data.get("recipient"), 500)
    subject = clean_text(data.get("subject") or data.get("reason") or data.get("title") or data.get("topic"), 1000)
    title = clean_text(data.get("title"), 500)
    document_type = re.sub(r"\s+", " ", clean_text(data.get("document_type") or data.get("type"), 40).lower())
    if document_type == "test":
        create_word_test(target, document, data)
        return
    formal_type = document_type in {"letter", "ariza", "tushuntirish", "tushuntirish xati", "tilxat"}
    if formal_type:
        normal.font.name = "Times New Roman"
        normal.font.size = Pt(14)
        normal.font.color.rgb = RGBColor(0, 0, 0)
        normal.paragraph_format.line_spacing = 1.5
        normal._element.rPr.rFonts.set(qn("w:eastAsia"), "Times New Roman")

    table_data = None if formal_type else word_table_data(data)
    if table_data:
        from docx.enum.section import WD_ORIENT

        if len(table_data["headers"]) > 6:
            section.orientation = WD_ORIENT.LANDSCAPE
            section.page_width, section.page_height = section.page_height, section.page_width
            section.left_margin = Cm(1.5)
            section.right_margin = Cm(1.5)
        table_title = clean_text(data.get("title") or data.get("topic") or data.get("subject"), 500) or "JADVAL"
        heading = document.add_paragraph()
        heading.alignment = WD_ALIGN_PARAGRAPH.CENTER
        heading.paragraph_format.space_after = Pt(10)
        run = heading.add_run(table_title.upper())
        run.bold = True
        run.font.size = Pt(16)
        run.font.color.rgb = RGBColor.from_string("1F4E78")
        subtitle = clean_text(data.get("subtitle"), 1000)
        if subtitle:
            subtitle_paragraph = document.add_paragraph(subtitle)
            subtitle_paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            subtitle_paragraph.paragraph_format.space_after = Pt(12)
        add_word_table(document, table_data)
        document.core_properties.title = table_title
        document.core_properties.author = clean_text(data.get("sender"), 300)
        document.core_properties.last_modified_by = ""
        document.save(target)
        return

    body = formal_document_body(document_type, data, sender, recipient, sender_address)
    if not body:
        body = text_lines(data.get("body") or data.get("content"), 2000)
    if not body:
        body = text_lines(data.get("paragraphs") or data.get("key_points"), 2000)
    if not body:
        body = [clean_text(data.get("reason"), 5000)]
    body = [line for line in body if line]
    if not body:
        raise ValueError("Word hujjati uchun matn yoki asosiy fikrlar yetarli emas.")

    if formal_type and document_type != "tilxat":
        block_values = [value for value in (recipient, sender, sender_address) if value]
        for index, value in enumerate(block_values):
            paragraph = document.add_paragraph()
            paragraph.alignment = WD_ALIGN_PARAGRAPH.LEFT
            paragraph.paragraph_format.left_indent = Cm(0)
            paragraph.paragraph_format.right_indent = Cm(8)
            paragraph.paragraph_format.space_after = Pt(2)
            paragraph.paragraph_format.line_spacing = 1
            if index == len(block_values) - 1:
                paragraph.paragraph_format.space_after = Pt(10)
            paragraph.add_run(value)
    elif contact:
        paragraph = document.add_paragraph()
        paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        paragraph.paragraph_format.space_after = Pt(10)
        run = paragraph.add_run(contact)
        run.font.size = Pt(9)
        run.font.color.rgb = RGBColor.from_string("64748B")

    standard_titles = {
        "ariza": "ARIZA",
        "tushuntirish": "TUSHUNTIRISH XATI",
        "tushuntirish xati": "TUSHUNTIRISH XATI",
        "tilxat": "T I L X A T",
        "letter": "XAT",
    }
    heading_text = standard_titles.get(document_type) if formal_type else None
    heading_text = heading_text or subject or title or "H U J J A T"
    heading = document.add_paragraph()
    heading.alignment = WD_ALIGN_PARAGRAPH.CENTER
    heading.paragraph_format.space_before = Pt(10 if formal_type else 0)
    heading.paragraph_format.space_after = Pt(10)
    heading.paragraph_format.keep_with_next = True
    heading_run = heading.add_run(heading_text.upper())
    heading_run.bold = True
    heading_run.font.size = Pt(14 if formal_type else 16)
    heading_run.font.name = "Times New Roman" if formal_type else "Calibri"
    heading_run.font.color.rgb = RGBColor(0, 0, 0) if formal_type else RGBColor.from_string("1F4E78")

    if not formal_type and subject and subject.upper() != heading_text.upper():
        subject_paragraph = document.add_paragraph()
        subject_paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        subject_paragraph.paragraph_format.space_after = Pt(12)
        subject_paragraph.paragraph_format.keep_with_next = True
        subject_run = subject_paragraph.add_run(f"Mavzu: {subject}")
        subject_run.bold = True
        subject_run.font.size = Pt(11)
    elif not formal_type:
        subtitle = clean_text(data.get("subtitle"))
        if subtitle:
            subtitle_paragraph = document.add_paragraph()
            subtitle_paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            subtitle_paragraph.paragraph_format.space_after = Pt(12)
            run = subtitle_paragraph.add_run(subtitle)
            run.italic = True
            run.font.color.rgb = RGBColor.from_string("64748B")

    for line in body:
        paragraph = document.add_paragraph()
        paragraph.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY if formal_type else WD_ALIGN_PARAGRAPH.LEFT
        if formal_type:
            paragraph.paragraph_format.first_line_indent = Cm(1.25)
        if not formal_type and isinstance(data.get("key_points"), list) and not clean_text(data.get("body") or data.get("content")):
            paragraph.style = document.styles["List Bullet"]
        paragraph.add_run(line)

    date_text = datetime.now().strftime("%d.%m.%Y") if formal_type else (clean_text(data.get("date")) or datetime.now().strftime("%d.%m.%Y"))
    date_paragraph = document.add_paragraph()
    if formal_type:
        date_paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    date_paragraph.paragraph_format.space_before = Pt(14)
    date_paragraph.paragraph_format.space_after = Pt(16)
    date_run = date_paragraph.add_run(date_text)
    date_run.font.size = Pt(14 if formal_type else 11)
    date_run.font.color.rgb = RGBColor(0, 0, 0) if formal_type else RGBColor.from_string("475569")

    signature = clean_text(data.get("signature") or data.get("sender"), 500)
    if formal_type and signature:
        signature_label = document.add_paragraph()
        signature_label.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        signature_label.paragraph_format.space_before = Pt(10)
        signature_label.paragraph_format.space_after = Pt(2)
        signature_label.add_run("Imzo: ____________")
        signature_paragraph = document.add_paragraph()
        signature_paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        signature_paragraph.paragraph_format.space_after = Pt(0)
        signature_paragraph.add_run(signature)
    elif not formal_type and signature:
        signature_paragraph = document.add_paragraph()
        signature_paragraph.paragraph_format.space_before = Pt(10)
        signature_paragraph.add_run(signature)

    document.core_properties.title = heading_text
    document.core_properties.author = sender
    document.core_properties.last_modified_by = ""
    document.core_properties.subject = subject
    document.save(target)


ALLOWED_EXCEL_FUNCTIONS = {
    "SUM", "AVERAGE", "IF", "MIN", "MAX", "COUNT", "COUNTA", "COUNTIF", "SUMIF", "ROUND", "ABS",
}


def safe_formula(value):
    formula = clean_text(value, 1000)
    if not formula.startswith("="):
        raise ValueError("Excel formulasi '=' belgisi bilan boshlanishi kerak.")
    if re.search(r"[\[\]{}\\]|https?://|WEBSERVICE|HYPERLINK|DDE|CMD|POWERSHELL", formula, re.I):
        raise ValueError("Xavfsiz bo'lmagan Excel formulasi rad etildi.")
    functions = set(re.findall(r"([A-Z][A-Z0-9._]*)\s*\(", formula.upper()))
    if any(function not in ALLOWED_EXCEL_FUNCTIONS for function in functions):
        raise ValueError("Ruxsat etilmagan Excel funksiyasi ishlatildi.")
    formula_structure = re.sub(r'"(?:[^"]|"")*"', '""', formula)
    if re.search(r"[^\w\s+\-*/^&%=<>(),.:;\"]", formula_structure, re.I):
        raise ValueError("Excel formulasida noto'g'ri belgilar bor.")
    return formula


def excel_value(value):
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, (int, float)):
        return value
    text = clean_text(value, 4000)
    if re.fullmatch(r"-?\d+", text):
        try:
            return int(text)
        except ValueError:
            return text
    if re.fullmatch(r"-?(?:\d+\.\d+|\d+[.,]\d+)", text):
        try:
            return float(text.replace(",", "."))
        except ValueError:
            return text
    return text


def create_excel(target, data):
    from openpyxl import Workbook
    from openpyxl.formatting.rule import DataBarRule
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    workbook = Workbook()
    worksheet = workbook.active
    sheet_name = re.sub(r"[\\/*?:\[\]]", " ", clean_text(data.get("sheet_name") or data.get("title") or "Hisobot", 31))
    worksheet.title = (sheet_name or "Hisobot")[:31]
    raw_headers = data.get("headers") if isinstance(data.get("headers"), list) else []
    if len(raw_headers) > 200:
        raise ValueError("Excel jadvali chekaradan katta: eng ko'pi 200 ustun.")
    headers = text_lines(raw_headers, 200)
    if not headers:
        raise ValueError("Excel jadvali uchun ustunlar ro'yxati yetarli emas.")
    width = len(headers)
    rows = data.get("rows") if isinstance(data.get("rows"), list) else []
    if len(rows) > 100000:
        raise ValueError("Excel jadvali chekaradan katta: eng ko'pi 100 000 qator.")
    if any(isinstance(row, list) and len(row) > width for row in rows):
        raise ValueError("Excel jadvalidagi qator ustunlar sonidan ortiq qiymatga ega.")
    if len(rows) * width > 2000000:
        raise ValueError("Excel jadvali juda katta: 2 000 000 katakdan ortiq bo'lmasligi kerak.")

    title = clean_text(data.get("title") or data.get("topic"), 500)
    subtitle = clean_text(data.get("subtitle") or data.get("description"), 1000)
    worksheet.merge_cells(start_row=1, start_column=1, end_row=1, end_column=width)
    worksheet.cell(1, 1, title or worksheet.title)
    worksheet.cell(1, 1).font = Font(name="Aptos Display", size=18, bold=True, color="FFFFFF")
    worksheet.cell(1, 1).fill = PatternFill("solid", fgColor="17365D")
    worksheet.cell(1, 1).alignment = Alignment(horizontal="left", vertical="center")
    worksheet.row_dimensions[1].height = 32
    if subtitle:
        worksheet.merge_cells(start_row=2, start_column=1, end_row=2, end_column=width)
        worksheet.cell(2, 1, subtitle)
        worksheet.cell(2, 1).font = Font(name="Aptos", size=10, italic=True, color="475569")
        worksheet.cell(2, 1).alignment = Alignment(wrap_text=True, vertical="center")
        worksheet.row_dimensions[2].height = 30

    header_row = 4
    for column, header in enumerate(headers, 1):
        cell = worksheet.cell(header_row, column, header)
        cell.font = Font(name="Aptos", size=11, bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="1F4E78")
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    worksheet.row_dimensions[header_row].height = 28

    thin = Side(style="thin", color="D9E2F3")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    numeric_columns = set()
    for row_index, row in enumerate(rows, header_row + 1):
        if not isinstance(row, list):
            row = [row]
        for column in range(1, width + 1):
            raw = row[column - 1] if column <= len(row) else None
            value = safe_formula(raw) if isinstance(raw, str) and raw.strip().startswith("=") else excel_value(raw)
            cell = worksheet.cell(row_index, column, value)
            cell.font = Font(name="Aptos", size=10, color="1F2937")
            cell.fill = PatternFill("solid", fgColor="F3F6FA" if row_index % 2 == 0 else "FFFFFF")
            cell.border = border
            cell.alignment = Alignment(vertical="center", wrap_text=True)
            if isinstance(value, (int, float)):
                numeric_columns.add(column)
                cell.number_format = "#,##0.00" if isinstance(value, float) else "#,##0"
            elif isinstance(value, str) and value.startswith("="):
                cell.number_format = "#,##0.00"

    formulas = data.get("formulas") if isinstance(data.get("formulas"), list) else []
    for item in formulas[:10000]:
        if not isinstance(item, dict):
            continue
        address = clean_text(item.get("cell") or item.get("address"), 20).upper()
        if not re.fullmatch(r"[A-Z]{1,3}[1-9]\d*", address):
            raise ValueError("Excel formula manzili noto'g'ri.")
        cell = worksheet[address]
        cell.value = safe_formula(item.get("formula"))
        cell.font = Font(name="Aptos", size=10, bold=True, color="1F4E78")
        cell.fill = PatternFill("solid", fgColor="E2F0D9")
        cell.border = border

    last_data_row = header_row + len(rows)
    summary_row = last_data_row + 2
    if rows and numeric_columns:
        worksheet.cell(summary_row, 1, "Jami")
        worksheet.cell(summary_row + 1, 1, "O'rtacha")
        for column in sorted(numeric_columns):
            letter = get_column_letter(column)
            range_text = f"{letter}{header_row + 1}:{letter}{last_data_row}"
            sum_cell = worksheet.cell(summary_row, column, f"=SUM({range_text})")
            average_cell = worksheet.cell(summary_row + 1, column, f"=AVERAGE({range_text})")
            for cell in (sum_cell, average_cell):
                cell.number_format = "#,##0.00"
                cell.font = Font(name="Aptos", size=10, bold=True, color="17365D")
                cell.fill = PatternFill("solid", fgColor="DDEBF7")
                cell.border = border
        for row_number in (summary_row, summary_row + 1):
            worksheet.cell(row_number, 1).font = Font(name="Aptos", size=10, bold=True, color="17365D")
            worksheet.cell(row_number, 1).fill = PatternFill("solid", fgColor="DDEBF7")
            worksheet.cell(row_number, 1).border = border
        if numeric_columns:
            first_numeric = get_column_letter(min(numeric_columns))
            worksheet.conditional_formatting.add(
                f"{first_numeric}{header_row + 1}:{first_numeric}{last_data_row}",
                DataBarRule(start_type="min", end_type="max", color="5B9BD5", showValue=True),
            )

    for column in range(1, width + 1):
        max_length = len(str(worksheet.cell(header_row, column).value or ""))
        for row in range(header_row + 1, min(last_data_row, header_row + 50) + 1):
            max_length = max(max_length, len(str(worksheet.cell(row, column).value or "")))
        worksheet.column_dimensions[get_column_letter(column)].width = min(max(max_length + 3, 12), 42)
    worksheet.freeze_panes = f"B{header_row + 1}" if width > 6 else f"A{header_row + 1}"
    worksheet.print_title_rows = f"{header_row}:{header_row}"
    worksheet.auto_filter.ref = f"A{header_row}:{get_column_letter(width)}{max(header_row, last_data_row)}"
    worksheet.sheet_view.showGridLines = False
    worksheet.page_setup.orientation = "landscape"
    worksheet.page_setup.fitToWidth = 1
    worksheet.sheet_properties.pageSetUpPr.fitToPage = True
    workbook.calculation.fullCalcOnLoad = True
    workbook.calculation.forceFullCalc = True
    workbook.properties.title = title or worksheet.title
    workbook.properties.creator = ""
    workbook.properties.lastModifiedBy = ""
    workbook.save(target)


PALETTES = {
    "navy": ("0B1F33", "2DD4BF", "F8FAFC", "CBD5E1"),
    "blue": ("102A43", "60A5FA", "F8FAFC", "DBEAFE"),
    "emerald": ("083344", "34D399", "F0FDFA", "CCFBF1"),
    "purple": ("2E1065", "C084FC", "FAF5FF", "E9D5FF"),
    "sunset": ("431407", "FB923C", "FFF7ED", "FFEDD5"),
}


def set_shape_fill(shape, color):
    shape.fill.solid()
    shape.fill.fore_color.rgb = __import__("pptx").dml.color.RGBColor.from_string(color)
    shape.line.fill.background()


def add_textbox(slide, left, top, width, height, text, size, color, bold=False, align=None):
    from pptx.dml.color import RGBColor
    from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
    from pptx.util import Inches, Pt

    box = slide.shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height))
    frame = box.text_frame
    frame.clear()
    frame.word_wrap = True
    frame.margin_left = Inches(0.04)
    frame.margin_right = Inches(0.04)
    frame.margin_top = Inches(0.02)
    frame.margin_bottom = Inches(0.02)
    frame.vertical_anchor = MSO_ANCHOR.MIDDLE
    paragraph = frame.paragraphs[0]
    paragraph.text = clean_text(text, 2000)
    paragraph.font.name = "Aptos"
    paragraph.font.size = Pt(size)
    paragraph.font.bold = bold
    paragraph.font.color.rgb = RGBColor.from_string(color)
    if align is not None:
        paragraph.alignment = align
    return box


def mix_color(first, second, amount):
    first_rgb = tuple(int(first[index:index + 2], 16) for index in (0, 2, 4))
    second_rgb = tuple(int(second[index:index + 2], 16) for index in (0, 2, 4))
    return "".join(f"{round(a + (b - a) * amount):02X}" for a, b in zip(first_rgb, second_rgb))


def add_watermark(slide, color):
    from pptx.enum.text import PP_ALIGN

    add_textbox(slide, 11.35, 7.12, 1.45, 0.2, "Kvant AI", 4, color, False, PP_ALIGN.RIGHT)


def normalize_slides(data, topic):
    raw_slides = data.get("slides") if isinstance(data.get("slides"), list) else []
    slides = []
    for item in raw_slides[:20]:
        if isinstance(item, str):
            item = {"title": item, "bullets": []}
        if not isinstance(item, dict):
            continue
        title = clean_text(item.get("title") or item.get("heading"), 500)
        bullets = text_lines(item.get("bullets") or item.get("points") or item.get("content"), 8)
        section = clean_text(item.get("section"), 100)
        table_data = None
        if isinstance(item.get("table"), dict):
            table_headers = text_lines(item["table"].get("headers"), 6)
            table_rows = item["table"].get("rows") if isinstance(item["table"].get("rows"), list) else []
            if table_headers and table_rows:
                table_data = {
                    "headers": table_headers,
                    "rows": [[clean_text(value, 500) for value in (row if isinstance(row, list) else [row])[:len(table_headers)]] for row in table_rows[:8]],
                }
        if title or bullets or table_data:
            slides.append({"section": section, "title": title, "bullets": bullets, "table": table_data})
    if not slides:
        points = text_lines(data.get("key_points") or data.get("points"), 8)
        slides = [
            {"section": "Kirish", "title": topic, "bullets": [clean_text(data.get("purpose")) or "Taqdimotning maqsadi va asosiy yo'nalishi."]},
            {"section": "Asosiy qism", "title": "Asosiy g'oyalar", "bullets": points or [topic]},
            {"section": "Faktlar", "title": "Muhim faktlar", "bullets": text_lines(data.get("facts"), 8)},
            {"section": "Xulosa", "title": "Xulosa", "bullets": [clean_text(data.get("conclusion")) or "Asosiy g'oyalarni jamlab, keyingi qadamlarni belgilash."]},
        ]
    section_names = " ".join(item["section"].lower() for item in slides)
    required = ["Kirish", "Asosiy qism", "Faktlar", "Xulosa"]
    for name in required:
        if name.lower() not in section_names:
            if name == "Kirish":
                slides.insert(0, {"section": name, "title": topic, "bullets": [clean_text(data.get("audience")) or "Taqdimot mavzusi va maqsadi."]})
            elif name == "Asosiy qism":
                index = min(1, len(slides))
                slides.insert(index, {"section": name, "title": "Asosiy qism", "bullets": text_lines(data.get("key_points"), 8) or [topic]})
            elif name == "Faktlar":
                slides.insert(max(0, len(slides) - 1), {"section": name, "title": "Faktlar", "bullets": text_lines(data.get("facts"), 8) or ["Taqdimot mazmunidagi tekshirilgan faktlar va misollar."]})
            else:
                slides.append({"section": name, "title": "Xulosa", "bullets": [clean_text(data.get("conclusion")) or "Asosiy natijalar va keyingi qadamlar."]})
    return slides


def create_powerpoint(target, data):
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import PP_ALIGN
    from pptx.util import Inches, Pt

    presentation = Presentation()
    presentation.slide_width = Inches(13.333333)
    presentation.slide_height = Inches(7.5)
    blank_layout = presentation.slide_layouts[6]
    topic = require_text(data, "topic", "title", "subject")
    subtitle = clean_text(data.get("subtitle") or data.get("audience"), 1000)
    date_text = clean_text(data.get("date")) or datetime.now().strftime("%d.%m.%Y")
    palette_name = clean_text(data.get("theme"), 30).lower()
    background, accent, foreground, muted = PALETTES.get(palette_name, PALETTES["navy"])
    show_branding = data.get("branding") is not False
    watermark_color = mix_color(background, muted, 0.08)

    title_slide = presentation.slides.add_slide(blank_layout)
    title_slide.background.fill.solid()
    title_slide.background.fill.fore_color.rgb = RGBColor.from_string(background)
    band = title_slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0), Inches(0), Inches(0.22), Inches(7.5))
    set_shape_fill(band, accent)
    add_textbox(title_slide, 0.9, 1.15, 11.4, 0.45, "TAQDIMOT", 14, accent, True)
    add_textbox(title_slide, 0.9, 1.85, 11.4, 2.1, topic, 36, foreground, True)
    if subtitle:
        add_textbox(title_slide, 0.95, 4.15, 10.8, 0.85, subtitle, 20, muted)
    add_textbox(title_slide, 0.95, 6.45, 11.2, 0.4, date_text, 12, muted)
    if show_branding:
        add_watermark(title_slide, watermark_color)

    for number, item in enumerate(normalize_slides(data, topic), 1):
        slide = presentation.slides.add_slide(blank_layout)
        slide.background.fill.solid()
        slide.background.fill.fore_color.rgb = RGBColor.from_string(background)
        top_band = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0), Inches(0), Inches(13.333333), Inches(0.12))
        set_shape_fill(top_band, accent)
        add_textbox(slide, 0.75, 0.38, 11.8, 0.32, item["section"].upper() or f"SLAYD {number}", 12, accent, True)
        add_textbox(slide, 0.75, 0.85, 11.8, 0.9, item["title"] or topic, 28, foreground, True)
        line = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.78), Inches(1.88), Inches(1.1), Inches(0.06))
        set_shape_fill(line, accent)
        bullets = item["bullets"] or ([] if item.get("table") else [topic])
        if item.get("table"):
            table_data = item["table"]
            shape = slide.shapes.add_table(len(table_data["rows"]) + 1, len(table_data["headers"]), Inches(0.82), Inches(2.15), Inches(11.65), Inches(4.25))
            table = shape.table
            for column, header in enumerate(table_data["headers"]):
                cell = table.cell(0, column)
                cell.text = header
                cell.fill.solid()
                cell.fill.fore_color.rgb = RGBColor.from_string(accent)
                for paragraph in cell.text_frame.paragraphs:
                    paragraph.font.name = "Aptos"
                    paragraph.font.size = Pt(11)
                    paragraph.font.bold = True
                    paragraph.font.color.rgb = RGBColor.from_string(background)
            for row_index, values in enumerate(table_data["rows"], 1):
                for column, value in enumerate(values):
                    cell = table.cell(row_index, column)
                    cell.text = value
                    cell.fill.solid()
                    cell.fill.fore_color.rgb = RGBColor.from_string(background if row_index % 2 else muted)
                    for paragraph in cell.text_frame.paragraphs:
                        paragraph.font.name = "Aptos"
                        paragraph.font.size = Pt(10)
                        paragraph.font.color.rgb = RGBColor.from_string(foreground)
        else:
            box = slide.shapes.add_textbox(Inches(0.82), Inches(2.15), Inches(11.65), Inches(4.25))
            frame = box.text_frame
            frame.clear()
            frame.word_wrap = True
            frame.margin_left = Inches(0.08)
            frame.margin_right = Inches(0.08)
            for index, bullet in enumerate(bullets):
                paragraph = frame.paragraphs[0] if index == 0 else frame.add_paragraph()
                paragraph.text = clean_text(bullet, 2000)
                paragraph.font.name = "Aptos"
                paragraph.font.size = Pt(21 if len(bullets) <= 4 else 18)
                paragraph.font.color.rgb = RGBColor.from_string(foreground)
                paragraph.space_after = Pt(13)
                paragraph.level = 0
                paragraph.text = f"•  {paragraph.text}"
        add_textbox(slide, 0.78, 6.85, 10.9, 0.3, topic, 10, muted)
        add_textbox(slide, 11.85, 6.85, 0.7, 0.3, f"{number:02d}", 10, accent, True, PP_ALIGN.RIGHT)
        if show_branding:
            add_watermark(slide, watermark_color)

    presentation.core_properties.title = topic
    presentation.core_properties.subject = subtitle
    presentation.core_properties.author = ""
    presentation.core_properties.last_modified_by = ""
    presentation.save(target)


def main():
    try:
        payload = json.load(sys.stdin)
        target = Path(payload["target"]).resolve()
        if not target.parent.is_dir():
            raise ValueError("Fayl saqlanadigan papka mavjud emas.")
        data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
        kind = payload.get("kind")
        if kind == "word":
            create_word(target, data)
        elif kind == "excel":
            create_excel(target, data)
        elif kind == "powerpoint":
            create_powerpoint(target, data)
        else:
            raise ValueError("Qo'llab-quvvatlanmaydigan Office hujjat turi.")
        if not target.is_file() or target.stat().st_size == 0:
            raise ValueError("Office fayli yaratilmadi.")
        print(json.dumps({"ok": True, "path": str(target)}, ensure_ascii=False))
    except Exception as error:
        print(f"KVANT_OFFICE_ERROR: {error}", file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
