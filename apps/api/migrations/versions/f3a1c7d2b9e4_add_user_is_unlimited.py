"""add users.is_unlimited (internal test accounts)

Revision ID: f3a1c7d2b9e4
Revises: e9cf85b3c3b4
Create Date: 2026-12-01 11:30:00.000000

Same shape as cc6affc07954's users.is_admin: NOT NULL with
server_default='false', so existing rows backfill to a normal
(credit-metered) account. The default stays in place permanently —
"not unlimited" is the desired default, not just a one-time backfill.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f3a1c7d2b9e4'
down_revision: Union[str, None] = 'e9cf85b3c3b4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('users', sa.Column('is_unlimited', sa.Boolean(), nullable=False, server_default=sa.text('false')))


def downgrade() -> None:
    op.drop_column('users', 'is_unlimited')
