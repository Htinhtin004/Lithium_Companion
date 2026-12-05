"""German health insurance number (KVNR, Krankenversichertennummer).

Format: one capital letter, eight digits, one check digit (10 characters).
Check digit: the letter becomes its two-digit alphabet position (A=01 ... Z=26);
the resulting ten digits are weighted 1,2,1,2,...; two-digit products are
replaced by their digit sum; the total modulo 10 is the check digit.
"""
import re

_PATTERN = re.compile(r"^[A-Z][0-9]{9}$")


def check_digit(first9):
    if not re.match(r"^[A-Z][0-9]{8}$", first9):
        raise ValueError("expected a capital letter followed by 8 digits")
    digits = "%02d" % (ord(first9[0]) - 64) + first9[1:]
    total = 0
    for i, ch in enumerate(digits):
        product = int(ch) * (1 if i % 2 == 0 else 2)
        total += product // 10 + product % 10
    return total % 10


def make(first9):
    return first9 + str(check_digit(first9))


def is_valid(kvnr):
    return bool(_PATTERN.match(kvnr or "")) and check_digit(kvnr[:9]) == int(kvnr[9])
