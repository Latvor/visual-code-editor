"""Unit prices from cost tiers, and discounts."""

from inventory.model import Item


def tier_markup(cost, tiers):
    markup = 1.0
    for threshold, rate in sorted(tiers):
        if cost >= threshold:
            markup = rate
    return markup


def unit_price(item, tiers):
    if not isinstance(item, Item):
        raise TypeError("a price needs an Item")
    return round(item.unit_cost * tier_markup(item.unit_cost, tiers), 2)


def apply_discount(price, rate):
    return round(price * (1 - rate), 2)
