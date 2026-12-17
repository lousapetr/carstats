def required[T](value: T | None, name: str) -> T:
    """Narrow a nullable field the caller knows is set; None is a programming error (a 500)."""
    if value is None:
        raise RuntimeError(f"Missing {name}")
    return value
