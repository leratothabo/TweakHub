"""merge reviews and user-is-unlimited heads

Revision ID: a5eb9626b951
Revises: f1a2b3c4d5e6, f3a1c7d2b9e4
Create Date: 2026-12-04 11:40:00.000000

Pure merge point -- no schema change of its own. f1a2b3c4d5e6 (add reviews)
and f3a1c7d2b9e4 (add user.is_unlimited) were both authored against the same
parent (e9cf85b3c3b4) independently -- they'd sat as unapplied .patch files
on a desktop copy of this repo for a while before being recovered and
applied to the canonical repo in the same session, which is how they ended
up as two divergent heads once both landed on main. `alembic upgrade head`
refuses to run with two heads present (it won't guess which one you meant),
which is exactly what broke the API container's migration step on this
redeploy. This file just tells Alembic the two branches converge here so
there is one linear head again; each parent migration's own
upgrade()/downgrade() already did its real schema work. Same pattern as
93ce8a25dda4 (merge subscriptions and ozow heads).
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a5eb9626b951'
down_revision: Union[str, Sequence[str], None] = ('f1a2b3c4d5e6', 'f3a1c7d2b9e4')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
