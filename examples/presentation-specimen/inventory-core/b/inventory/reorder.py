"""Reorder quantities from demand history, lead time and a service level."""

import math

Z_TABLE = {0.90: 1.28, 0.95: 1.65, 0.98: 2.05, 0.99: 2.33}


def z_score(service_level):
    levels = sorted(Z_TABLE)
    for level in levels:
        if service_level <= level:
            return Z_TABLE[level]
    return Z_TABLE[levels[-1]]


def reorder_quantity(history, lead_time, service_level):
    """Units to order so stock covers lead-time demand at the service level."""
    # Demand and lead time are counted in the same periods.
    if not history:
        return 0
    periods = len(history)
    mean = sum(history) / periods
    spread = 0.0
    for demand in history:
        spread += (demand - mean) ** 2
    deviation = math.sqrt(spread / periods)
    z = z_score(service_level)
    safety_stock = round(z * deviation * math.sqrt(lead_time), 2)
    reorder_point = mean * lead_time + safety_stock
    quantity = math.ceil(reorder_point)
    if quantity < 1:
        quantity = 1
    return quantity
