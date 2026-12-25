"""Informazioni sul computer (solo lettura, nessuna dipendenza)."""


def memory_info(path="/proc/meminfo"):
    """RAM del computer in byte: {'total', 'available'}. None se non si riesce a leggerla
    (per esempio fuori da Linux)."""
    values = {}
    try:
        with open(path, encoding="ascii", errors="replace") as handle:
            for line in handle:
                name, _, rest = line.partition(":")
                parts = rest.split()
                if name in ("MemTotal", "MemAvailable") and parts and parts[0].isdigit():
                    values[name] = int(parts[0]) * 1024          # il file è in kB
    except OSError:
        return None
    if "MemTotal" not in values or "MemAvailable" not in values:
        return None
    return {"total": values["MemTotal"], "available": min(values["MemAvailable"], values["MemTotal"])}
