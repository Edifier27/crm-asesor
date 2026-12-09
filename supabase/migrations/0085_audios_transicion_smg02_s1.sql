-- Audio de transición SMG02 → S1 (Darío, 9-dic-2026, cuenta de Gaby, chat de Romina Duarte).
-- Cuando ya se le cotizó el SMG02 y el cliente pide un plan más económico, el audio que corresponde es el de TRANSICIÓN
-- ("Del SMG02 al S1"), no el "S1 general". Estaba cargado como "cuando consulta por plan s1" y el general como
-- "cuando el cliente es AMBA y pregunta que cubre S1", y la IA se iba al general. El código ahora también hace el cambio
-- solo (lib/ia/reglas-mensaje.js, transicionSmg02S1); esto es lo que lee la IA para elegir de entrada.
-- Idempotente: se puede correr más de una vez.

update public.audios
   set cuando_usar = 'Cuando ya se le cotizó el SMG02 y el cliente pide un plan más económico, o consulta por el S1 después de ver el SMG02 (AMBA). Es el audio que se manda ANTES de cotizar el S1, en lugar del audio general del S1.'
 where titulo = 'Del SMG02 AL S1 transicion GABY';

update public.audios
   set cuando_usar = 'Cuando el cliente es AMBA y pregunta qué cubre el S1 sin haber pasado por el SMG02. Si ya se le cotizó el SMG02 y pide algo más económico, NO uses este: va el audio de transición Del SMG02 al S1.'
 where titulo = 'S1 general GABY';
