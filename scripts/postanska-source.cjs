const POSTANSKA_URL = 'https://www.posted.co.rs/korisno/kursna-lista.html';
const POSTANSKA_FEED = 'https://www.posted.co.rs/kursna-json.php';

function parsePostanska(data, fetchedAt) {
    const rows = data?.Kursna_lista?.Valuta;
    if (!Array.isArray(rows)) throw new Error('Poštanska: курсовой список недоступен.');

    const quotes = ['EUR', 'USD'].map(from => {
        const matches = rows.filter(row => row?.Oznaka_valute === from);
        const row = matches[0];
        const rate = row?.Klkup_kurs;
        const date = /^(\d{2})\.(\d{2})\.(\d{4})\.?$/.exec(row?.Vreme);
        if (matches.length !== 1 || !date || !Number.isFinite(rate) || rate <= 0) {
            throw new Error(`Poštanska: некорректный курс покупки ${from}.`);
        }
        const sourceDate = `${date[3]}-${date[2]}-${date[1]}`;
        return {
            source: 'postanska', from, to: 'RSD', rate, fetchedAt, sourceDate,
            available: true, sourceUrl: POSTANSKA_URL, publisher: 'Banka Poštanska Štedionica',
            note: 'Официальный безналичный курс покупки. Зачисление по карте может отличаться.'
        };
    });
    if (quotes[0].sourceDate !== quotes[1].sourceDate) {
        throw new Error('Poštanska: даты котировок EUR и USD не совпадают.');
    }
    return quotes;
}

module.exports = { POSTANSKA_FEED, parsePostanska };
