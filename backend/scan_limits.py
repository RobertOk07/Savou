"""Single-process admission limits. The proxy supplies a trusted client address."""

from collections import deque
from time import monotonic


class ScanLimits:
    def __init__(self, per_minute, per_day, concurrent, clock=monotonic):
        self.per_minute = per_minute
        self.per_day = per_day
        self.concurrent = concurrent
        self.clock = clock
        self.active = 0
        self.accepted = deque()

    def acquire(self, client):
        # Admission and release run on the same asyncio event loop without awaits.
        now = self.clock()
        while self.accepted and self.accepted[0][0] <= now - 86400:
            self.accepted.popleft()
        if len(self.accepted) >= self.per_day:
            return max(1, int(self.accepted[0][0] + 86400 - now + 1))
        recent = [time for time, address in reversed(self.accepted) if time > now - 60 and address == client]
        if len(recent) >= self.per_minute:
            return max(1, int(recent[-1] + 60 - now + 1))
        if self.active >= self.concurrent:
            return 5
        self.active += 1
        self.accepted.append((now, client))
        return None

    def release(self):
        self.active -= 1
