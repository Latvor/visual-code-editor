"""Plain-text reports over the stock."""

from inventory.pricing import apply_discount, tier_markup


def stock_value(stock, tiers):
    total = 0.0
    for sku, count in stock.counts.items():
        cost = stock.items[sku].unit_cost
        price = cost * tier_markup(cost, tiers)
        if count >= 500:
            price = apply_discount(price, 0.10)
        elif count >= 100:
            price = apply_discount(price, 0.05)
        total += price * count
    return round(total, 2)


def summary_line(stock):
    skus = len(stock.counts)
    units = sum(stock.counts.values())
    return f"{skus} SKUs, {units} units on hand"
