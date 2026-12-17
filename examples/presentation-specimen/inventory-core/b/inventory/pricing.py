"""Unit prices from cost tiers, and discounts."""

from inventory.model import Item


def tier_markup(cost, tiers):
    markup = 1.0
    for threshold, rate in sorted(tiers):
        if cost >= threshold:
            markup = rate
    return markup


def price_per_unit(item, tiers):
    if not isinstance(item, Item):
        raise TypeError("a price needs an Item")
    return round(item.unit_cost * tier_markup(item.unit_cost, tiers), 2)


def apply_discount(price, rate):
    rate = min(max(rate, 0.0), 0.9)
    return round(price * (1 - rate), 2)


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
