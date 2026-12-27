#!/usr/bin/env bash
# Load build-settings.conf from the repository root.
# Values already set in the environment take precedence over the file.
_build_settings_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$_build_settings_root/build-settings.conf" ]]; then
  while IFS= read -r _line || [[ -n "$_line" ]]; do
    _line="${_line#"${_line%%[![:space:]]*}"}"
    [[ -z "$_line" || "$_line" == \#* || "$_line" != *=* ]] && continue
    _key="${_line%%=*}"
    _value="${_line#*=}"
    _key="${_key%"${_key##*[![:space:]]}"}"
    _value="${_value%%#*}"
    _value="${_value#"${_value%%[![:space:]]*}"}"
    _value="${_value%"${_value##*[![:space:]]}"}"
    [[ "$_key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    if [[ -z "${!_key:-}" ]]; then
      printf -v "$_key" '%s' "$_value"
      export "$_key"
    fi
  done < "$_build_settings_root/build-settings.conf"
  unset _line _key _value
fi
unset _build_settings_root
