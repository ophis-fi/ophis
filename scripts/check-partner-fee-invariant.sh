#!/usr/bin/env bash
# Check declarations, not just comments, tests or incidental string matches.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
python3 - <<'PY'
from pathlib import Path
import re
import sys

safe = '0x858f0F5eE954846D47155F5203c04aF1819eCeF8'
ts = r"^export const OPHIS_PARTNER_FEE_RECIPIENT\s*=\s*'([^']+)'\s+as (?:const|`0x\$\{string\}`);?$"
rust = r'^pub const OPHIS_PARTNER_FEE_RECIPIENT: Address\s*=\s*address!\("([^"]+)"\);$'
checks = {
    'apps/frontend/libs/common-const/src/feeRecipient.ts': ts,
    'apps/frontend/apps/cowswap-frontend/src/ophis/partnerFeeDefault.ts': ts,
    'packages/sdk/src/partner-fee.ts': ts,
    'apps/backend/crates/app-data/src/app_data.rs': rust,
    'infra/shared/cron/security_watch.py': r"^FEE_SAFE = '([^']+)'$",
}
for path, pattern in checks.items():
    text = Path(path).read_text()
    if re.findall(pattern, text, re.M) != [safe]:
        sys.exit(f'Incorrect or missing fee Safe declaration in {path}')
    if pattern == rust and not re.search(
        r'^pub const PARTNER_FEE_RECIPIENT_ALLOWLIST: &\[Address\] = &\[OPHIS_PARTNER_FEE_RECIPIENT\];$', text, re.M
    ):
        sys.exit('Review the static backend fee allowlist')
print('OK. Frontend, SDK, backend and monitoring agree on the fee Safe.')
PY
