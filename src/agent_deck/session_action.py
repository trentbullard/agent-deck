from enum import Enum


class SessionAction(Enum):
    """What the user can ask the deck to do with a directory."""

    START_SESSION = "Start session here"
    ONE_SHOT_PROMPT = "One-shot prompt"
