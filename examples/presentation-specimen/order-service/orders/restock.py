"""Plan what to reorder for each SKU in stock."""

from inventory.reorder import reorder_quantity

LEAD_TIME = 2
SERVICE_LEVEL = 0.95


def plan_restock(stock, history):
    plan = {}
    for sku in sorted(stock.counts):
        needed = reorder_quantity(history.get(sku, []), LEAD_TIME, SERVICE_LEVEL)
        shortfall = needed - stock.counts[sku]
        if shortfall > 0:
            plan[sku] = shortfall
    return plan
