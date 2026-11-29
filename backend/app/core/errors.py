class UserInputError(ValueError):
    """A user-facing rejection; `main.py` maps it to 400 with the message as `detail`.

    Raise it only with a Czech message meant for the user. Any other ValueError stays
    a 500, so a library or programming error never leaks its text as a 400.
    """
