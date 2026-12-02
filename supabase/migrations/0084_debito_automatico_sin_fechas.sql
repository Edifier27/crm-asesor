-- Débito automático: solo se dice que se puede adherir, sin hablar de fechas (Darío, 2-dic-2026).
-- La IA le dijo a una clienta que la fecha de débito se elige entre el 5, el 10 o el 20; no es verdad.
-- La frase estaba en la base de conocimiento ("Pago: IVA, debito y primer mes", una por cuenta) y en un
-- aprendizaje pendiente. Se corrige la nota y se descarta el aprendizaje para que nadie lo apruebe.
-- Es idempotente: si ya se corrió no cambia nada.

update public.conocimiento
   set contenido = replace(
         contenido,
         '- Fecha de debito a eleccion: el 5, el 10 o el 20.',
         '- Debito automatico: se puede adherir. Si pregunta, responder solo "si, se puede adherir a debito automatico". Nunca hablar de fechas de debito ni de vencimiento.')
 where contenido like '%Fecha de debito a eleccion: el 5, el 10 o el 20.%';

update public.aprendizajes
   set estado = 'descartado', revisado_at = now(), actualizado_at = now()
 where estado <> 'descartado'
   and (ejemplo ilike '%el 5, el 10 o el 20%' or como_lo_hace ilike '%(5, 10 o 20)%');
