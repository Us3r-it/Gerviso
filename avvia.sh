#!/bin/sh
# Avvia Gerviso da qualsiasi cartella: apre l'interfaccia nel browser predefinito.
cd "$(dirname "$0")" && exec python3 -B -m ia_locale "$@"
