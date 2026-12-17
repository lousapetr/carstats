"""cache daily currency rates

Revision ID: 836761e48372
Revises: 34f34fddc763
Create Date: 2026-12-17 10:30:11.421630

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '836761e48372'
down_revision: Union[str, Sequence[str], None] = '34f34fddc763'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('currencyratedaily',
    sa.Column('currency', sa.Enum('CZK', 'EUR', 'PLN', 'HUF', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'RON', name='currency'), nullable=False),
    sa.Column('rate_to_czk', sa.Float(), nullable=False),
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('rate_date', sa.Date(), nullable=False),
    sa.Column('fetched_at', sa.DateTime(), nullable=False),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('rate_date', 'currency', name='uq_currencyratedaily_rate_date_currency')
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table('currencyratedaily')
