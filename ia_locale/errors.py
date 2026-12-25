"""Public validation messages and minimal local diagnostics (no raw exception data)."""
import logging
import sqlite3


class ValidationError(ValueError):
    """An intentional, user-facing validation message, not an arbitrary ValueError."""


def internal_error(stage, exc):
    # No exception message, traceback, request, URL, path, prompt or credentials.
    category = ('database' if isinstance(exc, sqlite3.Error) else
                'io' if isinstance(exc, OSError) else
                'value' if isinstance(exc, ValueError) else 'unexpected')
    logging.getLogger('ia_locale').warning('Errore interno [%s/%s]', stage, category)
    return 'Errore interno. Riprova; se persiste, consulta la diagnostica locale.'
