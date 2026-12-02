
import os
import sqlite3
import secrets
from datetime import datetime
from zoneinfo import ZoneInfo
from dotenv import load_dotenv

load_dotenv()

import discord
from discord import app_commands
from discord.ext import commands, tasks

# =========================
# CONFIGURATION
# =========================

TOKEN = os.getenv("DISCORD_TOKEN")
TIMEZONE = ZoneInfo("Europe/Paris")
DRAW_DATE = datetime(2026, 12, 18, 20, 0, tzinfo=TIMEZONE)
DB_FILE = "bot_pokemon.db"

intents = discord.Intents.default()
bot = commands.Bot(command_prefix="!", intents=intents)

# =========================
# DATABASE
# =========================

db = sqlite3.connect(DB_FILE)
db.execute("""
CREATE TABLE IF NOT EXISTS participants (
    name TEXT PRIMARY KEY COLLATE NOCASE,
    tickets INTEGER NOT NULL DEFAULT 0
)
""")
db.execute("""
CREATE TABLE IF NOT EXISTS attendance (
    name TEXT NOT NULL COLLATE NOCASE,
    day TEXT NOT NULL,
    tickets INTEGER NOT NULL,
    PRIMARY KEY (name, day)
)
""")
db.execute("""
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
)
""")
db.commit()


def get_setting(key):
    result = db.execute(
        "SELECT value FROM settings WHERE key = ?", (key,)
    ).fetchone()
    return result[0] if result else None


def set_setting(key, value):
    db.execute(
        "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
        (key, str(value))
    )
    db.commit()


def is_admin(interaction: discord.Interaction):
    return interaction.user.guild_permissions.administrator


# =========================
# TIRAGE AU SORT
# =========================

async def perform_draw(channel):
    if get_setting("drawn") == "yes":
        await channel.send("Le tirage a déjà été effectué.")
        return

    participants = db.execute(
        "SELECT name, tickets FROM participants WHERE tickets > 0"
    ).fetchall()

    if not participants:
        await channel.send("Impossible de faire le tirage : aucun ticket attribué.")
        return

    total = sum(tickets for _, tickets in participants)
    winning_ticket = secrets.randbelow(total)
    winner = None
    current = 0

    for name, tickets in participants:
        current += tickets
        if winning_ticket < current:
            winner = name
            break

    # Verrouillage du tirage pour éviter un deuxième gagnant
    set_setting("drawn", "yes")

    await channel.send("🎟️ **FIN DES INSCRIPTIONS !**")
    await channel.send(
        f"👥 Participants : **{len(participants)}**\n"
        f"🎫 Tickets au total : **{total}**"
    )

    names = [
        f"• {name} : {tickets} ticket(s)"
        for name, tickets in participants
    ]

    message = "**Liste des participants :**\n" + "\n".join(names)

    # Discord limite les messages à 2000 caractères
    for start in range(0, len(message), 1900):
        await channel.send(message[start:start + 1900])

    await channel.send(
        f"🎉🎉 **LE GAGNANT EST : {winner} !** 🎉🎉"
    )


# =========================
# COMMANDES DISCORD
# =========================

@bot.tree.command(name="ajouter", description="Ajouter un dresseur")
@app_commands.describe(nom="Nom du dresseur")
async def ajouter(interaction: discord.Interaction, nom: str):
    if not is_admin(interaction):
        return await interaction.response.send_message(
            "Tu n'as pas la permission.", ephemeral=True
        )

    nom = nom.strip()

    if not nom:
        return await interaction.response.send_message(
            "Le nom ne peut pas être vide.", ephemeral=True
        )

    try:
        db.execute(
            "INSERT INTO participants (name, tickets) VALUES (?, 0)",
            (nom,)
        )
        db.commit()
    except sqlite3.IntegrityError:
        return await interaction.response.send_message(
            f"⚠️ **{nom}** est déjà inscrit.", ephemeral=True
        )

    await interaction.response.send_message(
        f"✅ **{nom}** a été ajouté aux participants."
    )


@bot.tree.command(name="attribuer", description="Attribuer les tickets d'un dresseur")
@app_commands.describe(
    nom="Nom exact du dresseur",
    tickets="1 pour une présence partielle, 3 pour une présence intégrale"
)
@app_commands.choices(tickets=[
    app_commands.Choice(name="Présence partielle (+1)", value=1),
    app_commands.Choice(name="Présence intégrale (+3)", value=3)
])
async def attribuer(
    interaction: discord.Interaction,
    nom: str,
    tickets: app_commands.Choice[int]
):
    if not is_admin(interaction):
        return await interaction.response.send_message(
            "Tu n'as pas la permission.", ephemeral=True
        )

    participant = db.execute(
        "SELECT name FROM participants WHERE name = ? COLLATE NOCASE",
        (nom.strip(),)
    ).fetchone()

    if not participant:
        return await interaction.response.send_message(
            "Dresseur introuvable. Utilise d'abord `/ajouter`.",
            ephemeral=True
        )

    day = datetime.now(TIMEZONE).date().isoformat()
    nom = participant[0]

    try:
        db.execute(
            "INSERT INTO attendance (name, day, tickets) VALUES (?, ?, ?)",
            (nom, day, tickets.value)
        )
        db.execute(
            "UPDATE participants SET tickets = tickets + ? WHERE name = ?",
            (tickets.value, nom)
        )
        db.commit()
    except sqlite3.IntegrityError:
        return await interaction.response.send_message(
            f"⚠️ Des tickets ont déjà été attribués à **{nom}** aujourd'hui.",
            ephemeral=True
        )

    await interaction.response.send_message(
        f"✅ **{nom}** reçoit **{tickets.value} ticket(s)** !"
    )



@bot.tree.command(name="participants", description="Afficher les participants")
async def participants(interaction: discord.Interaction):

    rows = db.execute(
        "SELECT name, tickets FROM participants ORDER BY name"
    ).fetchall()

    total = sum(tickets for _, tickets in rows)

    introduction = (
        "🎟️ **GRAND TIRAGE AU SORT POKÉMON GO**\n\n"
        "Bienvenue au grand tirage au sort de la communauté Pokémon GO de Haguenau ! 🍀\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "🍀 **COMMENT AUGMENTER TES CHANCES ?**\n\n"
        "Chaque ticket représente une chance de gagner !\n"
        "• 1 ticket = 1 chance\n"
        "• 3 tickets = 3 chances\n\n"
        "Plus tu possèdes de tickets, plus tu as de chances de gagner !\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "🎲 **COMMENT FONCTIONNE LE TIRAGE ?**\n\n"
        "Chaque ticket possède un numéro. Le bot tire un numéro au hasard "
        "pour désigner le gagnant !\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "📅 **DATE DU TIRAGE**\n\n"
        "Vendredi 18 décembre 2026 à 20h00.\n"
        "Le gagnant sera annoncé automatiquement !\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "📍 **COMMENT PARTICIPER ?**\n\n"
        "Retrouve toutes les informations ici :\n"
        "https://discord.com/channels/1483588116219429026/1548754380159975606\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "🎫 **LISTE DES PARTICIPANTS**\n\n"
    )

    lignes = [
        f"• **{name}** : {tickets} ticket(s)"
        for name, tickets in rows
    ]

    if not lignes:
        lignes = ["Aucun participant pour le moment."]

    messages = []
    message_actuel = introduction

    for ligne in lignes:
        if len(message_actuel) + len(ligne) + 1 > 1900:
            messages.append(message_actuel)
            message_actuel = ""

        message_actuel += ligne + "\n"

    message_actuel += (
        f"\n━━━━━━━━━━━━━━━━━━━━\n"
        f"🎟️ **TOTAL : {total} tickets distribués**"
    )

    messages.append(message_actuel)

    # Répondre à la commande avant d'envoyer les messages
    await interaction.response.send_message(
        "📢 La liste des participants est publiée ci-dessous !"
    )

    # Publier toute la présentation et la liste
    for message in messages:
        await interaction.channel.send(message)



@bot.tree.command(name="statistiques", description="Voir les statistiques du tirage")
async def statistiques(interaction: discord.Interaction):
    count, total = db.execute(
        "SELECT COUNT(*), COALESCE(SUM(tickets), 0) FROM participants"
    ).fetchone()

    await interaction.response.send_message(
        f"👥 Participants : **{count}**\n"
        f"🎫 Tickets attribués : **{total}**\n"
        f"📅 Tirage prévu : **18 décembre 2026 à 20h00**"
    )


@bot.tree.command(name="configurer", description="Choisir le salon du tirage automatique")
async def configurer(interaction: discord.Interaction):
    if not is_admin(interaction):
        return await interaction.response.send_message(
            "Tu n'as pas la permission.", ephemeral=True
        )

    set_setting("channel_id", interaction.channel_id)

    await interaction.response.send_message(
        "✅ Ce salon sera utilisé pour le tirage automatique."
    )


@bot.tree.command(name="tirage", description="Lancer le tirage au sort")
async def tirage(interaction: discord.Interaction):
    if not is_admin(interaction):
        return await interaction.response.send_message(
            "Tu n'as pas la permission.", ephemeral=True
        )

    await interaction.response.defer()
    await perform_draw(interaction.channel)


# =========================
# TIRAGE AUTOMATIQUE
# =========================

@tasks.loop(seconds=30)
async def automatic_draw():
    now = datetime.now(TIMEZONE)

    if now < DRAW_DATE:
        return

    if get_setting("drawn") == "yes":
        return

    channel_id = get_setting("channel_id")

    if not channel_id:
        return

    channel = bot.get_channel(int(channel_id))

    if channel is None:
        try:
            channel = await bot.fetch_channel(int(channel_id))
        except discord.HTTPException:
            return

    await perform_draw(channel)


@bot.event
async def on_ready():
    await bot.tree.sync()
    print(f"Bot connecté : {bot.user}")

    if not automatic_draw.is_running():
        automatic_draw.start()


# =========================
# DEMARRAGE
# =========================

if not TOKEN:
    raise RuntimeError(
        "Le token DISCORD_TOKEN est manquant."
    )

bot.run(TOKEN)