"""
Tax calculation service for Conduit BSS.

================================================================================
STUB IMPLEMENTATION -- returns $0.00 in tax for every invoice.
================================================================================

This module exists so the rest of the billing pipeline has a stable interface
to call. Replace the body of `calculate_tax()` with a real provider integration
when you're ready. The function signature, return shape, and call site in
billing_activities.py do NOT need to change -- only the body of this function.

================================================================================
WHERE TO FILL IN REAL TAX MATH
================================================================================

The TODO blocks inside `calculate_tax()` mark exactly where each piece of the
real integration goes. Search this file for "TODO(tax-provider)" to find them.

ISP-SPECIFIC TAX LANDSCAPE (so you know what you're walking into)
--------------------------------------------------------------------------------
Telecom + ISP billing taxes are MUCH harder than retail sales tax. A residential
internet bill in the US can carry a dozen or more separate tax/fee lines, each
with its own jurisdiction, rate, base, and rounding rules:

  STATE / LOCAL
    - State sales tax (varies by state, by service type within state)
    - County sales tax
    - City / municipality sales tax
    - Special district taxes (transit, school, stadium)
    - State USF (Universal Service Fund -- some states only)
    - State E911 / 988 fees
    - Franchise fees (% of gross revenue, varies by city, video especially)

  FEDERAL
    - Federal USF (~30%+ of *interstate* revenue; rate set quarterly by FCC)
    - Federal Excise Tax on local voice service (3%; voice only)
    - Telecommunications Relay Service (TRS) fund

  PER-LINE FEES (flat, regardless of revenue)
    - Federal E911 fee
    - State E911 fee
    - Local E911 fee
    - Regulatory recovery / cost recovery surcharges

Different services are taxed differently:
  - Broadband internet is generally NOT subject to most telecom taxes after
    the Internet Tax Freedom Act (ITFA), but state sales tax still applies in
    a handful of states.
  - VoIP / voice service is subject to nearly all of the above.
  - Video service has its own franchise fees on top.
  - Installation fees, equipment fees, late fees have their own rules.

PROVIDER OPTIONS (in order of telco-aware -> generic)
--------------------------------------------------------------------------------
1. Avalara AvaTax for Communications (CommunicationsCalcTaxes API)
     - Telco-specific, knows USF / E911 / franchise / etc.
     - Most common in ISP billing systems
     - Expensive; per-transaction pricing

2. Vertex Communications Tax
     - Enterprise telco/utility tax engine
     - Probably overkill for our size

3. SureTax (CCH SureTax)
     - Telecom-focused, smaller-mid market
     - Competitive pricing vs Avalara

4. TaxJar (now Stripe)
     - General retail; weak on telco
     - Good if you only need basic state sales tax (broadband-only ISPs)

5. Stripe Tax
     - Easy if already on Stripe
     - Effectively the same engine as TaxJar; not telco-aware
     - Fine for broadband-only states with simple sales tax

================================================================================
HOW TO REPLACE THE STUB
================================================================================

1. Pick a provider, sign up, get API credentials. Add to .env.example:
     TAX_PROVIDER=avalara              # or taxjar, suretax, etc.
     TAX_API_KEY=...
     TAX_ACCOUNT_NUMBER=...            # Avalara-specific

2. Add the provider's Python SDK to workers/requirements.txt:
     avalara-sdk>=0.2.0                # or taxjar, etc.

3. Replace the body of `calculate_tax()` below. Read the structured params,
   call the provider, translate their response into TaxBreakdown entries.

4. The return shape (TaxResult) is the contract. Don't change it without also
   updating generate_invoice in billing_activities.py.

5. The provider call SHOULD be async + retry-safe. If it grows substantially,
   extract this whole function into a separate activity (@activity.defn) and
   have generate_invoice call it via workflow.execute_activity instead of an
   in-process function call. The current shape works for a fast inline call
   (Avalara responses are typically ~100-300ms); a slow/flaky provider
   warrants the extraction.
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass, field

logger = logging.getLogger("conduit.tax")

# Read at module load. Defaults to 'stub' when nothing is set so a missing
# env var doesn't quietly switch on a real provider in tests.
TAX_PROVIDER = os.environ.get("TAX_PROVIDER", "stub")


@dataclass
class TaxLineItem:
    """Represents one tax line on an invoice (e.g. 'CA State Sales Tax')."""
    name: str            # human-readable, shown on the invoice
    code: str            # provider tax code, e.g. 'US-CA-STATE-SALES'
    amount_cents: int    # always positive; sign is implicit (taxes add to total)
    rate: float | None = None  # optional rate (0.0725 = 7.25%) for line display


@dataclass
class TaxResult:
    """Full tax calculation result for an invoice."""
    total_tax_cents: int                          # sum of all breakdown amounts
    breakdown: list[TaxLineItem] = field(default_factory=list)
    provider: str = "stub"                        # which calculator produced this
    raw_response: dict | None = None              # provider blob, for audit/debug


@dataclass
class TaxInput:
    """
    Everything a tax provider needs to compute tax for an invoice.

    Each line item is passed individually because real providers compute tax
    per-line (some products are exempt, some have different rates).
    """
    account_id: str
    subtotal_cents: int

    # Service location -- jurisdiction is determined by where service is delivered.
    # All optional in the stub; the real provider will require these populated.
    service_state: str | None = None      # 2-letter state code: 'CA', 'ME'
    service_zip: str | None = None        # 5-digit zip
    service_city: str | None = None
    service_county: str | None = None

    # Customer tax-exempt flags from the account row.
    tax_exempt: bool = False
    tax_exempt_id: str | None = None

    # Per-line items. Each entry should at minimum have:
    #   - amount_cents (line subtotal pre-tax)
    #   - product_id (so we can look up service type / tax category)
    #   - subscription_id (for audit)
    # Stub doesn't actually use these; real provider will.
    line_items: list[dict] = field(default_factory=list)


async def calculate_tax(input: TaxInput) -> TaxResult:
    """
    Calculate tax for an invoice.

    STUB: always returns 0 cents and an empty breakdown.

    When a real provider lands, the body changes but the signature and return
    shape stay the same.
    """
    if input.tax_exempt:
        logger.info(
            f"Account {input.account_id} is tax-exempt "
            f"(id={input.tax_exempt_id!r}), returning $0.00"
        )
        return TaxResult(total_tax_cents=0, provider="stub-exempt")

    if TAX_PROVIDER == "stub":
        # ====================================================================
        # TODO(tax-provider): replace everything between these markers with the
        # real provider integration. See the module docstring for the menu of
        # options. The replacement should:
        #
        #   1. Build the provider's request payload from `input`:
        #      - jurisdiction:   input.service_state / city / county / zip
        #      - exemption:      input.tax_exempt / tax_exempt_id
        #      - line items:     iterate input.line_items, map each to the
        #                        provider's product/service-type code
        #
        #   2. Call the provider (async HTTP, ~100-300ms typical):
        #      response = await client.post(...)
        #
        #   3. Walk the response and build TaxLineItem entries -- one per
        #      tax line the provider returns. Typical providers return per-
        #      line tax PLUS aggregate tax-by-jurisdiction; pick the shape
        #      you prefer for invoice display. I'd suggest one TaxLineItem
        #      per jurisdiction/fee type so the invoice reads:
        #
        #        State Sales Tax (CA)         $4.50
        #        County Sales Tax (Alameda)   $1.20
        #        City Sales Tax (Oakland)     $0.30
        #        Federal USF                  $0.00   (broadband, exempt)
        #        E911 Fee (Federal)           $0.30
        #        E911 Fee (State)             $0.45
        #
        #   4. Sum the amounts into total_tax_cents (must match the sum of
        #      breakdown entries -- generate_invoice asserts this).
        #
        #   5. Store the raw provider response in raw_response for audit.
        #      We don't have an invoice_tax_audit table yet; either add one
        #      or stash the blob on invoice as a JSONB column.
        #
        #   6. Return TaxResult with provider name set ('avalara', etc.) so
        #      reporting can break down tax by provider over time.
        #
        # If the provider call fails, raise -- generate_invoice will retry
        # the whole activity. DO NOT silently return 0 on provider error;
        # under-collecting tax is a real legal liability.
        # ====================================================================
        logger.debug(
            f"calculate_tax stub: account={input.account_id} "
            f"subtotal={input.subtotal_cents}c -> $0.00"
        )
        return TaxResult(total_tax_cents=0, provider="stub")

    # Unknown provider name -- treat as misconfiguration. Don't silently fall
    # through to $0 tax; that's a quiet legal disaster waiting to happen.
    raise RuntimeError(
        f"Unknown TAX_PROVIDER={TAX_PROVIDER!r}. "
        "Set TAX_PROVIDER=stub explicitly or implement the provider in tax.py."
    )
