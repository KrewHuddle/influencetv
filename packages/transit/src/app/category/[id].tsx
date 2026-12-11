import React, { useEffect, useState } from "react";
import { FlatList, useWindowDimensions } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Loading, Message, Poster } from "@/components/ui";
import { api } from "@/lib/api";
import { C, PAD } from "@/lib/theme";
import type { ShowCard } from "@/lib/types";

/** Every show in one category, as a grid of posters. */
export default function Category() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { width } = useWindowDimensions();
  const [data, setData] = useState<{ category: { name: string }; shows: ShowCard[] } | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    api.get<{ category: { name: string }; shows: ShowCard[] }>(`/api/transit/category/${id}`).then(setData).catch(() => setError(true));
  }, [id]);

  if (error) return <Message title="Not found" body="That category isn't here anymore." />;
  if (!data) return <Loading />;
  const cols = 3;
  const w = Math.floor((width - PAD * 2 - 12 * (cols - 1)) / cols);
  return (
    <>
      <Stack.Screen options={{ title: data.category.name }} />
      <FlatList
        style={{ backgroundColor: C.bg }}
        data={data.shows}
        numColumns={cols}
        keyExtractor={(s) => s.id}
        columnWrapperStyle={{ gap: 12 }}
        contentContainerStyle={{ padding: PAD, gap: 18 }}
        renderItem={({ item }) => (
          <Poster
            width={w}
            title={item.title}
            image={item.image_url}
            subtitle={`${item.episode_count} episodes`}
            onPress={() => router.push({ pathname: "/show/[slug]", params: { slug: item.slug } })}
          />
        )}
      />
    </>
  );
}
