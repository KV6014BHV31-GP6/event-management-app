"""Read-only WhatsApp conversation backed by owned notices and offer decisions."""
from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.deps import get_current_user
from src.core.database import get_async_db
from src.journey.policy import fail, iso
from src.notifications.service import NotificationService
from src.users.models import UserModel, UserRoleEnum


router = APIRouter(prefix='/api/v2/notifications', tags=['notifications'])


@router.get('/whatsapp')
async def whatsapp_conversation(
    response: Response,
    registration_id: str | None = Query(default=None, min_length=1, max_length=64),
    user: UserModel = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    if user.role != UserRoleEnum.user:
        fail('FORBIDDEN', 403)
    response.headers['Cache-Control'] = 'no-store'
    service = NotificationService()
    replies = await service.participant_replies(db, user.id, registration_id)
    return {
        'messages': await service.participant_conversation(db, user.id, registration_id),
        'replies': replies,
        'as_of_utc': iso(),
    }
