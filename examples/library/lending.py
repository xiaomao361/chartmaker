"""A small independent host for the library A policy. Inputs are prevalidated."""

# @chartmaker: library.loan.duration role=parameter
STANDARD_DAYS = 14
# @chartmaker: library.loan.duration role=parameter
PREMIUM_DAYS = 30


# @chartmaker: library.loan.duration
def offer(collection, member):
    if collection == "reference":
        return {"allowed": False, "days": None}
    days = PREMIUM_DAYS if member == "premium" else STANDARD_DAYS
    return {"allowed": True, "days": days}


def desk_offer(collection, member):
    return offer(collection, member)
