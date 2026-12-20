
require("dotenv").config();

const {
    Client,
    GatewayIntentBits,
    REST,
    Routes,
    SlashCommandBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    EmbedBuilder
} = require("discord.js");

const fs = require("fs");
const crypto = require("crypto");

// =====================================
// CONFIGURATION
// =====================================

const TOKEN = process.env.DISCORD_TOKEN;

const AUTHORIZED_USERS = [
    "591366265004621834",
    "361152277194473473"
];

const DRAW_CHANNEL_ID = "1548754380159975606";
const DRAW_DATE = new Date("2026-12-18T20:00:00+01:00");
const CODE_CHANNEL_ID = "1483715463254114354";
const PLANNING_VALIDATION_CHANNEL_ID = "1578867518725034116";
const PLANNING_PUBLICATION_CHANNEL_ID = "1483589605117788261";
const PLANNING_API_URL = "https://scraped-duck.github.io/events.json";
const DATA_FILE = "./bot_pokemon.json";

const TEAMS = {
    mystic: { name: "Team Mystic", heading: "🔵 __Team Mystic__" },
    valor: { name: "Team Valor", heading: "🔴 __Team Valor__" },
    instinct: { name: "Team Instinct", heading: "🟡 __Team Instinct__" }
};

if (!TOKEN) {
    throw new Error("DISCORD_TOKEN manquant dans .env");
}

const client = new Client({
    intents: [GatewayIntentBits.Guilds]
});

function isAuthorized(interaction) {
    return AUTHORIZED_USERS.includes(interaction.user.id);
}

// =====================================
// SAUVEGARDE
// =====================================

let data = {
    participants: [],
    drawn: false,
    winner: null,
    drawnAt: null,
    trainerCodes: {},
    codePanelMessageId: null,
    weeklyPlanning: { lastDraftWeek: null, draftMessageId: null, draftText: null }
};

if (fs.existsSync(DATA_FILE)) {
    try {
        data = {
            ...data,
            ...JSON.parse(fs.readFileSync(DATA_FILE, "utf8"))
        };
    } catch (error) {
        console.error("Erreur de lecture :", error);
        throw new Error("Sauvegarde illisible : arrêt pour protéger les données.");
    }
}

if (!Array.isArray(data.participants)) data.participants = [];
if (!data.trainerCodes || typeof data.trainerCodes !== "object") data.trainerCodes = {};
if (!data.weeklyPlanning || typeof data.weeklyPlanning !== "object") {
    data.weeklyPlanning = { lastDraftWeek: null, draftMessageId: null, draftText: null };
}

// Migration automatique des anciens codes dresseur
// Un ancien personnage devient le premier de sa liste.
for (const [userId, value] of Object.entries(data.trainerCodes)) {
    if (value && !Array.isArray(value)) {
        data.trainerCodes[userId] = [value];
    }
}
saveData();

function saveData() {
    const tempFile = DATA_FILE + ".tmp";
    fs.writeFileSync(tempFile, JSON.stringify(data, null, 2));
    fs.renameSync(tempFile, DATA_FILE);
}

function findParticipant(name) {
    return data.participants.find(
        p => p.name.toLowerCase() === name.toLowerCase()
    );
}

// =====================================
// GESTION DES TICKETS
// =====================================

function modifyTickets(name, amount) {
    const participant = findParticipant(name);

    if (!participant) return "not_found";
    if (data.drawn) return "drawn";

    if (!participant.attendance) participant.attendance = {};

    if (amount > 0) {
        const today = new Date().toLocaleDateString("fr-CA", {
            timeZone: "Europe/Paris"
        });

        if (participant.attendance[today] !== undefined) {
            return "already_added";
        }

        participant.attendance[today] = amount;
        participant.tickets += amount;
    } else {
        const removal = Math.abs(amount);

        if (participant.tickets < removal) {
            return "insufficient";
        }

        participant.tickets -= removal;
    }

    saveData();
    return "success";
}

// =====================================
// MENU DES DRESSEURS DU TIRAGE
// =====================================

function createParticipantMenu() {
    const options = data.participants.slice(0, 25).map(p => ({
        label: p.name,
        value: p.name,
        description: `${p.tickets} ticket(s) bonus`
    }));

    const menu = new StringSelectMenuBuilder()
        .setCustomId("choisir_dresseur")
        .setPlaceholder("Choisir un dresseur")
        .addOptions(options);

    return new ActionRowBuilder().addComponents(menu);
}

// =====================================
// PANNEAU AUTOMATIQUE DES CODES DRESSEUR
// =====================================

function createCodePanelComponents() {
    const button = new ButtonBuilder()
        .setCustomId("ouvrir_formulaire_code")
        .setLabel("Ajouter / Modifier mon code")
        .setEmoji("➕")
        .setStyle(ButtonStyle.Success);

    return [new ActionRowBuilder().addComponents(button)];
}


function createCodePanelEmbeds() {
    const embeds = [];

    for (const [teamKey, team] of Object.entries(TEAMS)) {
        const members = Object.values(data.trainerCodes)
            .flat()
            .filter(entry => entry.team === teamKey)
            .sort((a, b) => a.name.localeCompare(b.name, "fr"));

        const description = members.length
            ? members.map(member =>
                `**${member.name}** → \`${member.trainerCode}\``
            ).join("\n")
            : "Aucun code enregistré pour le moment.";

        embeds.push(
            new EmbedBuilder()
                .setTitle(team.heading.replaceAll("__", ""))
                .setDescription(description.slice(0, 4000))
                .setColor(
                    teamKey === "mystic" ? 0x3498DB :
                        teamKey === "valor" ? 0xE74C3C : 0xF1C40F
                )
        );
    }

    return embeds;
}


async function updateCodePanel() {
    const channel = await client.channels.fetch(CODE_CHANNEL_ID);

    if (!channel || !channel.isTextBased() || !channel.messages) {
        throw new Error("Salon des codes dresseur introuvable ou inaccessible.");
    }

    const payload = {
        content: "📱 **CODES DRESSEUR POKÉMON GO**\nClique sur le bouton ci-dessous pour ajouter ton code ou modifier le tien. La liste se met à jour automatiquement.",
        embeds: createCodePanelEmbeds(),
        components: createCodePanelComponents()
    };

    let panelMessage = null;

    if (data.codePanelMessageId) {
        try {
            panelMessage = await channel.messages.fetch(data.codePanelMessageId);
        } catch {
            panelMessage = null;
        }
    }

    if (panelMessage) {
        await panelMessage.edit(payload);
    } else {
        panelMessage = await channel.send(payload);
        data.codePanelMessageId = panelMessage.id;
        saveData();
    }

    console.log("Panneau des codes dresseur actualisé.");
}

function normalizeTrainerCode(value) {
    return value.replace(/[\s-]/g, "");
}

function formatTrainerCode(value) {
    return value.replace(/(\d{4})(\d{4})(\d{4})/, "$1 $2 $3");
}

// =====================================
// COMMANDES DISCORD
// =====================================

const commands = [
    /* new SlashCommandBuilder()
         .setName("ajouter")
         .setDescription("Ajouter un dresseur")
         .addStringOption(option =>
             option.setName("nom")
                 .setDescription("Nom du dresseur")
                 .setRequired(true)
                 .setMaxLength(50)
         ),
 
     new SlashCommandBuilder()
         .setName("attribuer")
         .setDescription("Gérer les tickets d'un dresseur"),
 
     new SlashCommandBuilder()
         .setName("panneau")
         .setDescription("Ouvrir le panneau de gestion des tickets"),
 
     new SlashCommandBuilder()
         .setName("participants")
         .setDescription("Afficher la liste des participants"),
 
     new SlashCommandBuilder()
         .setName("statistiques")
         .setDescription("Afficher les statistiques du tirage"),
 
     new SlashCommandBuilder()
         .setName("tirage")
         .setDescription("Lancer le tirage au sort"),*/

    new SlashCommandBuilder()
        .setName("planning")
        .setDescription("Préparer ou actualiser le planning Pokémon GO de la semaine")
].map(command => command.toJSON());

// =====================================
// PLANNING HEBDOMADAIRE POKEMON GO
// =====================================


// =====================================
// PLANNING HEBDOMADAIRE POKEMON GO
// =====================================

function getParisParts(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Europe/Paris",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        weekday: "short",
        hourCycle: "h23"
    }).formatToParts(date);

    return Object.fromEntries(
        parts.map(part => [part.type, part.value])
    );
}

function getNextWeekRange(now = new Date()) {
    const paris = getParisParts(now);

    const current = new Date(
        `${paris.year}-${paris.month}-${paris.day}T12:00:00Z`
    );

    const day = current.getUTCDay();
    const daysUntilMonday = day === 0 ? 1 : 8 - day;

    const monday = new Date(current);
    monday.setUTCDate(monday.getUTCDate() + daysUntilMonday);

    const sunday = new Date(monday);
    sunday.setUTCDate(sunday.getUTCDate() + 6);

    const format = date =>
        new Intl.DateTimeFormat("fr-FR", {
            timeZone: "UTC",
            day: "numeric",
            month: "long"
        }).format(date);

    const key = [
        monday.getUTCFullYear(),
        String(monday.getUTCMonth() + 1).padStart(2, "0"),
        String(monday.getUTCDate()).padStart(2, "0")
    ].join("-");

    return {
        start: monday,
        end: new Date(sunday.getTime() + 86400000 - 1),
        key,
        label: `Du ${format(monday)} au ${format(sunday)}`
    };
}

// -------------------------------------
// RECUPERATION DES CHAMPS
// -------------------------------------

function getEventValue(event, keys) {
    for (const key of keys) {
        const value = event?.[key];

        if (value !== undefined && value !== null && value !== "") {
            return value;
        }
    }

    return null;
}

function parseEventDate(value) {
    if (!value) return null;

    let date;

    if (typeof value === "number") {
        date = new Date(value < 1e12 ? value * 1000 : value);
    } else if (typeof value === "string") {
        if (/^\d{10}$/.test(value)) {
            date = new Date(Number(value) * 1000);
        } else if (/^\d{13}$/.test(value)) {
            date = new Date(Number(value));
        } else {
            date = new Date(value);
        }
    } else {
        return null;
    }

    return Number.isNaN(date.getTime()) ? null : date;
}

function formatParisDateTime(date) {
    if (!date) return "Horaire à confirmer";

    return new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        weekday: "long",
        day: "numeric",
        month: "long",
        hour: "2-digit",
        minute: "2-digit"
    }).format(date);
}

// -------------------------------------
// TELECHARGEMENT DES EVENEMENTS
// -------------------------------------

async function fetchPokemonEvents() {
    console.log("Récupération des événements Pokémon GO...");

    const response = await fetch(PLANNING_API_URL, {
        headers: {
            "User-Agent": "PokeHag-DiscordBot/1.0",
            "Accept": "application/json"
        },
        signal: AbortSignal.timeout(20000)
    });

    if (!response.ok) {
        throw new Error(
            `API ScrapedDuck indisponible : HTTP ${response.status}`
        );
    }

    const payload = await response.json();

    const events = Array.isArray(payload)
        ? payload
        : payload.events || payload.data || payload.results || [];

    if (!Array.isArray(events)) {
        throw new Error("Format JSON des événements inconnu.");
    }

    console.log(`${events.length} événements récupérés.`);

    if (events.length > 0) {
        console.log(
            "Champs du premier événement :",
            Object.keys(events[0])
        );
    }

    return events;
}

// -------------------------------------
// CONSTRUCTION DU PLANNING
// -------------------------------------

async function buildWeeklyPlanning() {
    const range = getNextWeekRange();

    const events = await fetchPokemonEvents();

    const selected = events.map(event => {
        const title = getEventValue(event, [
            "name",
            "heading",
            "title",
            "eventName"
        ]);

        const start = parseEventDate(getEventValue(event, [
            "start",
            "startDate",
            "eventStart",
            "start_time",
            "begin"
        ]));

        const end = parseEventDate(getEventValue(event, [
            "end",
            "endDate",
            "eventEnd",
            "end_time",
            "finish"
        ]));

        const url = getEventValue(event, [
            "link",
            "url",
            "eventURL",
            "eventUrl"
        ]);

        const type = getEventValue(event, [
            "eventType",
            "type",
            "category"
        ]);

        return {
            title: title || "Événement Pokémon GO",
            start,
            end,
            url,
            type
        };
    }).filter(event => {
        if (!event.start) return false;

        return (
            event.start <= range.end &&
            (!event.end || event.end >= range.start)
        );
    });

    selected.sort((a, b) => a.start - b.start);

    console.log(
        `${selected.length} événements retenus pour ${range.label}.`
    );

    const lines = [
        "# 🔥 PROGRAMME DE LA SEMAINE • COMMUNAUTÉ HAGUENAU 🔥",
        `> 📅 **${range.label}**`,
        "",
        "Salut @everyone ! 👋",
        "",
        "Une nouvelle semaine Pokémon GO nous attend !",
        "Voici les événements prévus au programme :",
        ""
    ];

    if (!selected.length) {
        lines.push(
            "⚠️ Aucun événement trouvé pour cette semaine.",
            "",
            "Vérifiez les annonces officielles avant publication."
        );
    } else {
        for (const event of selected) {
            const type = event.type
                ? `*${Array.isArray(event.type) ? event.type.join(", ") : event.type}* · `
                : "";

            const timing = event.end
                ? `${formatParisDateTime(event.start)} → ${formatParisDateTime(event.end)}`
                : formatParisDateTime(event.start);

            lines.push(
                `• **${event.title}**`,
                `  ${type}${timing}${event.url ? ` · [Informations](${event.url})` : ""}`,
                ""
            );
        }
    }

    lines.push(
        "📍 **RENDEZ-VOUS COMMUNAUTÉ HAGUENAU**",
        "> À compléter avec les sorties locales de la semaine.",
        "",
        "ℹ️ Pensez à consulter les annonces en jeu : certains horaires ou détails peuvent évoluer.",
        "",
        "🔎 Source : https://leekduck.com/events/"
    );

    return {
        text: lines.join("\n"),
        weekKey: range.key
    };
}

// -------------------------------------
// BOUTONS
// -------------------------------------

function planningButtons() {
    return [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId("planning_publish")
                .setLabel("Publier")
                .setEmoji("✅")
                .setStyle(ButtonStyle.Success),

            new ButtonBuilder()
                .setCustomId("planning_refresh")
                .setLabel("Actualiser")
                .setEmoji("🔄")
                .setStyle(ButtonStyle.Primary),

            new ButtonBuilder()
                .setCustomId("planning_edit")
                .setLabel("Modifier")
                .setEmoji("✏️")
                .setStyle(ButtonStyle.Secondary)
        )
    ];
}

// -------------------------------------
// APERCU DU PLANNING
// -------------------------------------

function planningDraftPayload() {
    const description = (
        data.weeklyPlanning.draftText || "Aucun planning."
    ).slice(0, 4000);

    const embed = new EmbedBuilder()
        .setTitle("📝 Aperçu du planning — à valider")
        .setDescription(description)
        .setColor(0x3498DB)
        .setFooter({
            text: "Vérifie le contenu puis clique sur Publier."
        });

    return {
        content: "📅 **Brouillon hebdomadaire PokeHag**",
        embeds: [embed],
        components: planningButtons(),
        allowedMentions: { parse: [] }
    };
}

// -------------------------------------
// DECOUPAGE DES MESSAGES DISCORD
// -------------------------------------

function splitDiscordMessage(text, limit = 1900) {
    const chunks = [];
    let remaining = text;

    while (remaining.length > limit) {
        let cut = remaining.lastIndexOf("\n", limit);

        if (cut < Math.floor(limit * 0.6)) {
            cut = limit;
        }

        chunks.push(remaining.slice(0, cut));
        remaining = remaining.slice(cut).trimStart();
    }

    if (remaining) chunks.push(remaining);

    return chunks;
}

// -------------------------------------
// ENVOI OU ACTUALISATION DU BROUILLON
// -------------------------------------

async function sendOrUpdatePlanningDraft() {
    const channel = await client.channels.fetch(
        PLANNING_VALIDATION_CHANNEL_ID
    );

    if (!channel || !channel.isTextBased() || !channel.messages) {
        throw new Error("Salon de validation inaccessible.");
    }

    const generated = await buildWeeklyPlanning();

    data.weeklyPlanning.draftText = generated.text;
    data.weeklyPlanning.lastDraftWeek = generated.weekKey;

    let message = null;

    if (data.weeklyPlanning.draftMessageId) {
        message = await channel.messages.fetch(
            data.weeklyPlanning.draftMessageId
        ).catch(() => null);
    }

    if (message) {
        await message.edit(planningDraftPayload());
    } else {
        message = await channel.send(planningDraftPayload());

        data.weeklyPlanning.draftMessageId = message.id;
    }

    saveData();

    return message;
}

// -------------------------------------
// PUBLICATION DEFINITIVE
// -------------------------------------

async function publishWeeklyPlanning(interaction) {
    const text = data.weeklyPlanning.draftText;

    if (!text) {
        return interaction.reply({
            content: "⚠️ Aucun planning préparé. Utilise /planning.",
            ephemeral: true
        });
    }

    const channel = await client.channels.fetch(
        PLANNING_PUBLICATION_CHANNEL_ID
    );

    if (!channel || !channel.isTextBased()) {
        throw new Error("Salon de publication inaccessible.");
    }

    for (const chunk of splitDiscordMessage(text)) {
        await channel.send({
            content: chunk,
            allowedMentions: {
                parse: chunk.includes("@everyone") ? ["everyone"] : []
            }
        });
    }

    await interaction.update({
        content: "✅ Planning publié dans le salon définitif !",
        embeds: [],
        components: []
    });
}

// -------------------------------------
// PROGRAMMATION AUTOMATIQUE
// -------------------------------------

async function checkWeeklyPlanningSchedule() {
    const paris = getParisParts();
    const week = getNextWeekRange();

    // Chaque dimanche à partir de 18 h.
    if (paris.weekday !== "Sun") return;
    if (Number(paris.hour) < 18) return;

    // Une seule préparation par semaine.
    if (data.weeklyPlanning.lastDraftWeek === week.key) return;

    try {
        await sendOrUpdatePlanningDraft();

        console.log(
            `Planning préparé automatiquement : ${week.key}`
        );
    } catch (error) {
        console.error(
            "Erreur préparation planning :",
            error
        );
    }
}


// =====================================
// TIRAGE AU SORT
// =====================================
async function checkDrawSchedule() {
    /*if (data.drawn) return;

    const now = Date.now();

    if (now < DRAW_DATE.getTime()) return;

    try {
        const channel = await client.channels.fetch(DRAW_CHANNEL_ID);

        if (!channel || !channel.isTextBased()) {
            console.error("Salon du tirage introuvable !");
            return;
        }

        console.log("Date du tirage atteinte : lancement automatique !");
        await performDraw(channel);

    } catch (error) {
        console.error("Erreur lors du tirage automatique :", error);
    }*/
}

async function performDraw(channel) {
    //Mettre en place avant le tirage

   /* if (data.drawn) {
        await channel.send("⚠️ Le tirage a déjà été effectué.");
        return;
    }

    const participants = data.participants.filter(p => p.tickets > 0);
    const total = participants.reduce((sum, p) => sum + p.tickets, 0);

    if (total === 0) {
        await channel.send("⚠️ Aucun ticket bonus attribué. Tirage impossible.");
        return;
    }

    const winningNumber = crypto.randomInt(total);
    let current = 0;
    let winner = null;

    for (const participant of participants) {
        current += participant.tickets;

        if (winningNumber < current) {
            winner = participant;
            break;
        }
    }


    const announcement = [
        "@everyone",
        "",
        "# **__🎄 Résultat du concours de Noël 2026 🎄__**",
        "",
        "Merci à toutes les personnes qui nous ont rejoint sur la communauté Pokémon GO de Haguenau au cours des deux dernières semaines ! ❤️",
        "",
        "🎁 **LE GROS LOT À REMPORTER :**",
        "🏆 **2 500 PokéPièces offertes !**",
        "",
        "",
        "### 👥 **LISTE DES PARTICIPANTS**",
        "",
        "Voici la liste complète des participants au concours :",
        "",
        ...participants.map(p => `• **${p.name}**`),
        "",
        "",
        "# 🎉 **ET LE GRAND GAGNANT EST...** 🎉",
        "",
        `🏆 **${winner.name}** 🏆`,
        "",
        "🥳 Félicitations ! Tu remportes les **2 500 PokéPièces** !",
        "",
        "### 📌 **Prochaines étapes pour récupérer ton lot :**",
        "> :one: Envoie un message privé dans les **48 heures**.",
        "> :two: Valide ton identité pour officialiser ton gain.",
        "> :three: Prépare ton équipement, l'aventure approche !",
        "",
        "---",
        "",
        "Un immense **MERCI** à tous les participants ! 💚",
        "",
        "Restez à l'affût, d'autres surprises et événements arrivent très vite sur le serveur... Restez connectés ! 🚀",
        "",
        "💙💛❤️ **La communauté Pokémon GO de Haguenau**"
    ];


    let message = "";

    for (const line of announcement) {
        if ((message + line + "\n").length > 1900) {
            await channel.send(message);
            message = "";
        }

        message += line + "\n";
    }

    if (message) await channel.send(message);

    data.drawn = true;
    data.winner = winner.name;
    data.drawnAt = new Date().toISOString();
    saveData();*/
}

// =====================================
// DEMARRAGE DU BOT
// =====================================

let drawInterval = null;
let drawInProgress = false;


client.once("ready", async () => {
    console.log(`Bot connecté : ${client.user.tag}`);

    const rest = new REST({ version: "10" }).setToken(TOKEN);

    /*if (!global.drawInterval) {
        global.drawInterval = setInterval(checkDrawSchedule, 60000);
        await checkDrawSchedule();
    }*/

    try {
        await rest.put(
            Routes.applicationCommands(client.user.id),
            { body: commands }
        );
        console.log("Commandes enregistrées !");
    } catch (error) {
        console.error("Erreur commandes :", error);
    }

    try {
        await updateCodePanel();
    } catch (error) {
        console.error("Erreur panneau codes :", error);
    }

    if (!global.planningInterval) {
        global.planningInterval = setInterval(checkWeeklyPlanningSchedule, 60000);
        checkWeeklyPlanningSchedule();
    }
});

client.on("interactionCreate", async interaction => {
    try {
        // OUVRIR LE FORMULAIRE DES CODES DRESSEUR

        if (interaction.isButton() && interaction.customId === "ouvrir_formulaire_code") {
            const modal = new ModalBuilder()
                .setCustomId("formulaire_code_dresseur")
                .setTitle("Ajouter un personnage");

            const nameInput = new TextInputBuilder()
                .setCustomId("pseudo")
                .setLabel("Pseudo Pokémon GO")
                .setStyle(TextInputStyle.Short)
                .setPlaceholder("Exemple : Haguenau")
                .setMaxLength(50)
                .setRequired(true);

            const codeInput = new TextInputBuilder()
                .setCustomId("code")
                .setLabel("Code ami (12 chiffres)")
                .setStyle(TextInputStyle.Short)
                .setPlaceholder("0123 4567 8901")
                .setMinLength(12)
                .setMaxLength(14)
                .setRequired(true);

            const teamInput = new TextInputBuilder()
                .setCustomId("equipe")
                .setLabel("Équipe : Mystic, Valor ou Instinct")
                .setStyle(TextInputStyle.Short)
                .setPlaceholder("Mystic")
                .setMaxLength(10)
                .setRequired(true);

            modal.addComponents(
                new ActionRowBuilder().addComponents(nameInput),
                new ActionRowBuilder().addComponents(codeInput),
                new ActionRowBuilder().addComponents(teamInput)
            );

            return interaction.showModal(modal);
        }


        // ENREGISTREMENT DU FORMULAIRE DES CODES

        if (interaction.isModalSubmit() && interaction.customId === "formulaire_code_dresseur") {
            const name = interaction.fields.getTextInputValue("pseudo").trim();
            const rawCode = interaction.fields.getTextInputValue("code").trim();
            const code = normalizeTrainerCode(rawCode);
            const teamInput = interaction.fields.getTextInputValue("equipe").trim().toLowerCase();

            if (!/^\d{12}$/.test(code)) {
                return interaction.reply({
                    content: "❌ Le code ami doit contenir exactement 12 chiffres.",
                    ephemeral: true
                });
            }

            const teamAliases = {
                mystic: "mystic",
                bleu: "mystic",
                blue: "mystic",
                valor: "valor",
                rouge: "valor",
                red: "valor",
                instinct: "instinct",
                jaune: "instinct",
                yellow: "instinct"
            };

            const team = teamAliases[teamInput];

            if (!team) {
                return interaction.reply({
                    content: "❌ Équipe non reconnue. Écris Mystic, Valor ou Instinct.",
                    ephemeral: true
                });
            }

            // Récupération des personnages du joueur
            if (!Array.isArray(data.trainerCodes[interaction.user.id])) {
                const oldCharacter = data.trainerCodes[interaction.user.id];

                data.trainerCodes[interaction.user.id] = oldCharacter
                    ? [oldCharacter]
                    : [];
            }

            const characters = data.trainerCodes[interaction.user.id];

            // Vérifier si ce personnage existe déjà
            const existing = characters.find(
                character => character.name.toLowerCase() === name.toLowerCase()
            );

            if (existing) {
                // Modifier le personnage existant
                existing.name = name;
                existing.trainerCode = formatTrainerCode(code);
                existing.team = team;

                saveData();

                await interaction.reply({
                    content: `✅ Le personnage **${name}** a été modifié !`,
                    ephemeral: true
                });

            } else {
                // Maximum 4 personnages
                if (characters.length >= 4) {
                    return interaction.reply({
                        content: "⛔ Tu as déjà atteint la limite de 4 personnages !",
                        ephemeral: true
                    });
                }

                characters.push({
                    userId: interaction.user.id,
                    name,
                    trainerCode: formatTrainerCode(code),
                    team
                });

                saveData();

                await interaction.reply({
                    content: `✅ Le personnage **${name}** a été ajouté ! (${characters.length}/4)`,
                    ephemeral: true
                });
            }

            try {
                await updateCodePanel();
            } catch (error) {
                console.error("Erreur actualisation panneau codes :", error);
            }

            return;
        }


        // BOUTONS DU PLANNING
        if (interaction.isButton() && interaction.customId.startsWith("planning_")) {
            if (!isAuthorized(interaction)) {
                return interaction.reply({
                    content: "⛔ Tu n'es pas autorisé.",
                    ephemeral: true
                });
            }

            if (interaction.customId === "planning_refresh") {
                await interaction.deferUpdate();

                try {
                    await sendOrUpdatePlanningDraft();

                    console.log("Planning actualisé manuellement.");
                } catch (error) {
                    console.error("Erreur actualisation planning :", error);

                    await interaction.followUp({
                        content: "❌ Impossible d'actualiser le planning.",
                        ephemeral: true
                    });
                }

                return;
            }

            if (interaction.customId === "planning_publish") {
                return publishWeeklyPlanning(interaction);
            }

            if (interaction.customId === "planning_edit") {
                const modal = new ModalBuilder()
                    .setCustomId("planning_edit_modal")
                    .setTitle("Modifier le planning");

                const input = new TextInputBuilder()
                    .setCustomId("planning_text")
                    .setLabel("Texte du planning")
                    .setStyle(TextInputStyle.Paragraph)
                    .setRequired(true)
                    .setMaxLength(4000)
                    .setValue((data.weeklyPlanning.draftText || "").slice(0, 4000));

                modal.addComponents(
                    new ActionRowBuilder().addComponents(input)
                );

                return interaction.showModal(modal);
            }
        }

        // ENREGISTRER LA MODIFICATION DU PLANNING
        if (interaction.isModalSubmit() && interaction.customId === "planning_edit_modal") {
            if (!isAuthorized(interaction)) {
                return interaction.reply({
                    content: "⛔ Tu n'es pas autorisé.",
                    ephemeral: true
                });
            }

            data.weeklyPlanning.draftText = interaction.fields.getTextInputValue("planning_text");
            saveData();

            const channel = await client.channels.fetch(PLANNING_VALIDATION_CHANNEL_ID);
            const message = data.weeklyPlanning.draftMessageId
                ? await channel.messages.fetch(data.weeklyPlanning.draftMessageId).catch(() => null)
                : null;

            if (message) await message.edit(planningDraftPayload());

            return interaction.reply({
                content: "✅ Planning modifié.",
                ephemeral: true
            });
        }

        // COMMANDES SLASH
        if (interaction.isChatInputCommand()) {
            const command = interaction.commandName;

            if (command === "planning") {
                if (!isAuthorized(interaction)) {
                    return interaction.reply({
                        content: "⛔ Tu n'es pas autorisé.",
                        ephemeral: true
                    });
                }

                await interaction.deferReply({ ephemeral: true });
                const message = await sendOrUpdatePlanningDraft();

                return interaction.editReply(
                    `✅ Aperçu préparé : https://discord.com/channels/${interaction.guildId}/${PLANNING_VALIDATION_CHANNEL_ID}/${message.id}`
                );
            }

            /*const protectedCommands = ["ajouter", "attribuer", "panneau", "tirage"];

            if (protectedCommands.includes(command) && !isAuthorized(interaction)) {
                return interaction.reply({
                    content: "⛔ Tu n'es pas autorisé.",
                    ephemeral: true
                });
            }

            if (data.drawn && ["ajouter", "attribuer", "panneau"].includes(command)) {
                return interaction.reply({
                    content: "Les inscriptions sont fermées.",
                    ephemeral: true
                });
            }

            if (command === "ajouter") {
                const name = interaction.options.getString("nom").trim();

                if (findParticipant(name)) {
                    return interaction.reply({
                        content: `⚠️ ${name} est déjà inscrit.`,
                        ephemeral: true
                    });
                }

                data.participants.push({ name, tickets: 0, attendance: {} });
                saveData();

                return interaction.reply(`✅ ${name} a été ajouté !`);
            }

            if (command === "attribuer" || command === "panneau") {
                if (!data.participants.length) {
                    return interaction.reply({
                        content: "Aucun dresseur enregistré.",
                        ephemeral: true
                    });
                }

                return interaction.reply({
                    content: "🎟️ Choisis un dresseur :",
                    components: [createParticipantMenu()],
                    ephemeral: true
                });
            }

            if (command === "participants") {
                const total = data.participants.reduce((sum, p) => sum + p.tickets, 0);
                const lines = data.participants.map(p => `• **${p.name}** : ${p.tickets} ticket(s)`);

                return interaction.reply({
                    content: lines.length
                        ? `🎟️ **LISTE DES PARTICIPANTS**\n\n${lines.join("\n")}\n\nTotal : **${total} tickets**`
                        : "Aucun participant pour le moment."
                });
            }

            if (command === "statistiques") {
                const total = data.participants.reduce((sum, p) => sum + p.tickets, 0);

                return interaction.reply(
                    `👥 Participants : **${data.participants.length}**\n🎫 Tickets bonus : **${total}**\n📅 Tirage : **18 décembre 2026 à 20h00**`
                );
            }

            if (command === "tirage") {
                await interaction.deferReply({ ephemeral: true });
                const channel = await client.channels.fetch(DRAW_CHANNEL_ID);
                await performDraw(channel);
                return interaction.editReply("Le tirage a été traité.");
            }*/
        }

        // MENU DES DRESSEURS
       /* if (interaction.isStringSelectMenu() && interaction.customId === "choisir_dresseur") {
            if (!isAuthorized(interaction)) {
                return interaction.reply({
                    content: "⛔ Tu n'es pas autorisé.",
                    ephemeral: true
                });
            }

            const name = interaction.values[0];

            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`ticket:1:${Buffer.from(name).toString("base64url")}`).setLabel("+1 ticket").setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId(`ticket:3:${Buffer.from(name).toString("base64url")}`).setLabel("+3 tickets").setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId(`ticket:-1:${Buffer.from(name).toString("base64url")}`).setLabel("−1 ticket").setStyle(ButtonStyle.Danger),
                new ButtonBuilder().setCustomId(`ticket:-3:${Buffer.from(name).toString("base64url")}`).setLabel("−3 tickets").setStyle(ButtonStyle.Danger)
            );

            return interaction.reply({
                content: `👤 Dresseur sélectionné : **${name}**`,
                components: [row],
                ephemeral: true
            });
        }

        // BOUTONS TICKETS
        if (interaction.isButton() && interaction.customId.startsWith("ticket:")) {
            if (!isAuthorized(interaction)) {
                return interaction.reply({
                    content: "⛔ Tu n'es pas autorisé.",
                    ephemeral: true
                });
            }

            const [, amountText, encodedName] = interaction.customId.split(":");
            const amount = Number(amountText);
            const name = Buffer.from(encodedName, "base64url").toString();
            const result = modifyTickets(name, amount);

            const messages = {
                not_found: "❌ Dresseur introuvable.",
                drawn: "Le tirage est terminé.",
                already_added: "⚠️ Des tickets ont déjà été attribués aujourd'hui.",
                insufficient: "❌ Pas assez de tickets.",
                success: amount > 0
                    ? `✅ ${name} reçoit ${amount} ticket(s) !`
                    : `✅ ${name} perd ${Math.abs(amount)} ticket(s) !`
            };

            const participant = findParticipant(name);
            const remaining = participant ? `\n🎫 Nouveau total : **${participant.tickets}**` : "";

            return interaction.update({
                content: messages[result] + (result === "success" ? remaining : ""),
                components: []
            });
        }*/

    } catch (error) {
        console.error("Erreur interaction :", error);

        if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({
                content: "Une erreur est survenue. Consulte les journaux du bot.",
                ephemeral: true
            }).catch(() => { });
        }
    }
});

client.login(TOKEN);

